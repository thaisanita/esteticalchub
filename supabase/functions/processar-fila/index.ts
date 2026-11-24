// Edge Function: processar-fila
// O "carteiro" das mensagens automáticas: email (Resend, sempre ativo) e
// WhatsApp (robô próprio em whatsapp-bot/, só ativo se WHATSAPP_BOT_URL e
// BOT_SECRET estiverem configurados — ver whatsapp-bot/README.md).
//
// É chamada a cada poucos minutos pelo pg_cron (ver NOTIFICACOES_AUTOMATICAS.md).
// ATENÇÃO: no Supabase esta função está publicada com o nome "super-action"
// (é esse o URL que o cron chama), não "processar-fila".
// Fluxo, por canal:
//   1. reivindicar_notificacoes(canal) devolve um lote já trancado
//   2. para cada linha: resolve o destino, respeita opt-out, envia
//   3. marca 'enviado' / 'erro' / 'falhou' / 'cancelado'

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
// Remetente FIXO no código (não usa secret). O domínio esteticalchub.pt está
// verificado na Resend (conta suporte.esteticalchub@gmail.com).
const FROM_EMAIL = "EstetiCalcHub <lembretes@esteticalchub.pt>";
// Segredo do cron: está no cofre da base de dados (Vault, nome 'cron_secret')
// e é confirmado com public.validar_segredo_cron — a função nunca o lê.
// O CRON_SECRET antigo (variável de ambiente) já não é aceite: a troca acabou.
const ACEITAR_SEGREDO_ANTIGO = false;
const CRON_SECRET = Deno.env.get("CRON_SECRET");
const APP_URL = Deno.env.get("APP_URL") ?? "https://esteticalchub.pt";

// Robô de WhatsApp: opcional. Enquanto não estiverem definidos, as linhas de
// canal 'whatsapp' ficam paradas na fila (não são tocadas nem dão erro).
const WHATSAPP_BOT_URL = Deno.env.get("WHATSAPP_BOT_URL");
const BOT_SECRET = Deno.env.get("BOT_SECRET");

const LOTE = 50;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Fila = {
  id: string;
  agendamento_id: string;
  usuario_id: string;
  canal: string;
  antecedencia: string;
  data_disparo: string;
  status: string;
  tentativas: number;
  mensagem: string | null;
  assunto: string | null;
  destino: string | null;
  tipo?: string | null;
};

type Agendamento = {
  usuario_id?: string;
  cliente_id?: string | null;
  faltou?: boolean | null;
  confirmacao_status?: string | null;
  retoque_dias?: number | null;
  confirmacao_token?: string | null;
  cliente?: string;
  procedimento?: string;
  data?: string;
  hora?: string;
  hora_fim?: string;
  ponto_atendimento?: string;
  email_cliente?: string;
  telefone_cliente?: string;
  clientes?: {
    email?: string;
    telefone?: string;
    aceita_lembretes?: boolean;
    opt_out_token?: string;
  } | null;
};

function fmtData(iso: string) {
  try {
    return new Date(iso + "T00:00:00").toLocaleDateString("pt-BR");
  } catch {
    return iso;
  }
}

/** Texto de fallback para linhas antigas que não têm `mensagem` guardada. */
function montarMensagem(ag: Agendamento, antecedencia: string) {
  const quando = antecedencia === "1_dia" ? "amanhã" : "hoje";
  const nome = String(ag.cliente ?? "").split(" ")[0] || "tudo bem";
  const proc = ag.procedimento ?? "atendimento";
  const local = ag.ponto_atendimento ? ` Local: ${ag.ponto_atendimento}.` : "";
  return (
    `Olá, ${nome}! Passando para lembrar do seu agendamento de ${proc} ` +
    `${quando} (${fmtData(String(ag.data))}) às ${ag.hora}.${local} ` +
    `Qualquer imprevisto, é só responder. Até breve! ✨`
  );
}

function escaparHtml(texto: string) {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Envia um email pela Resend. O remetente é sempre o EstetiCalcHub; o nome
 * da profissional vai no texto ("Enviado por …") e as respostas da cliente
 * vão para o email da profissional (reply_to), não para lembretes@.
 */
async function enviarEmail(
  para: string,
  assunto: string,
  texto: string,
  optOutUrl: string,
  conviteICS: string | null,
  profissional: { nome: string; email: string | null },
) {
  const assinatura = `Enviado por ${profissional.nome} através do EstetiCalcHub.`;
  const textoCompleto = `${texto}\n\n${assinatura}`;
  const html =
    `<div style="font-family:system-ui,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#1e1b2e">` +
    texto.replace(/\n/g, "<br>") +
    (conviteICS
      ? `<p style="font-size:13px;color:#4b4458">📅 Convite de calendário anexado — abra para adicionar à sua agenda.</p>`
      : "") +
    `<p style="font-size:13px;color:#4b4458;margin-top:20px">Enviado por <strong>${escaparHtml(profissional.nome)}</strong> através do EstetiCalcHub.</p>` +
    `<hr style="border:none;border-top:1px solid #e5e0ef;margin:20px 0">` +
    `<p style="font-size:12px;color:#8a83a3">Não quer mais receber estes lembretes? ` +
    `<a href="${optOutUrl}" style="color:#8a83a3">Cancelar</a>.</p></div>`;

  const attachments = conviteICS
    ? [
        {
          filename: "convite.ics",
          content: paraBase64(conviteICS),
          content_type: "text/calendar; charset=utf-8; method=REQUEST",
        },
      ]
    : undefined;

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to: [para],
      ...(profissional.email ? { reply_to: profissional.email } : {}),
      subject: assunto,
      text: textoCompleto,
      html,
      attachments,
    }),
  });

  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Resend ${resp.status}: ${JSON.stringify(body)}`);
  }
  return body?.id as string | undefined;
}

async function enviarWhatsapp(usuarioId: string, telefone: string, texto: string) {
  const resp = await fetch(`${WHATSAPP_BOT_URL}/enviar`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-bot-secret": BOT_SECRET!,
    },
    body: JSON.stringify({ usuario_id: usuarioId, telefone, mensagem: texto }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Robô WhatsApp ${resp.status}: ${JSON.stringify(body)}`);
  }
}

async function finalizar(linha: Fila, patch: Record<string, unknown>) {
  await admin.from("fila_notificacoes").update(patch).eq("id", linha.id);
}

async function buscarAgendamento(agendamentoId: string): Promise<Agendamento | null> {
  const { data } = await admin
    .from("agendamentos")
    .select(
      "cliente, procedimento, data, hora, hora_fim, ponto_atendimento, email_cliente, telefone_cliente, cliente_id, " +
        "usuario_id, faltou, confirmacao_status, retoque_dias, confirmacao_token, " +
        "clientes:cliente_id ( email, telefone, aceita_lembretes, opt_out_token )",
    )
    .eq("id", agendamentoId)
    .maybeSingle();
  return data as Agendamento | null;
}

// ---------------------------------------------------------------------------
// Convite de calendário (.ics) anexado ao lembrete por email
// ---------------------------------------------------------------------------

const cacheOrganizador = new Map<string, { nome: string; email: string | null }>();

/**
 * Nome/email da profissional dona do agendamento: vai no texto do email
 * ("Enviado por …"), no reply_to e no campo ORGANIZER do convite.
 * Nome: o do perfil (como na barra de cima da app); senão o nome do negócio
 * da página pública; senão "a sua profissional". Nunca mostra o email.
 */
async function buscarOrganizador(usuarioId: string): Promise<{ nome: string; email: string | null }> {
  const emCache = cacheOrganizador.get(usuarioId);
  if (emCache) return emCache;

  const { data } = await admin.auth.admin.getUserById(usuarioId);
  const meta = data?.user?.user_metadata ?? {};
  let nome = String(meta.full_name || meta.name || "").trim();
  if (!nome) {
    const { data: pagina } = await admin
      .from("paginas_publicas")
      .select("nome_negocio")
      .eq("usuario_id", usuarioId)
      .maybeSingle();
    nome = String(pagina?.nome_negocio || "").trim();
  }
  const info = {
    nome: nome || "a sua profissional",
    email: data?.user?.email ?? null,
  };
  cacheOrganizador.set(usuarioId, info);
  return info;
}

/** Escapa vírgulas, ponto-e-vírgulas, barras invertidas e quebras de linha, conforme o RFC 5545. */
function escaparICS(texto: string) {
  return texto.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

/** Dobra linhas com mais de 75 octetos em continuações, conforme o RFC 5545. */
function dobrarLinhaICS(linha: string) {
  const enc = new TextEncoder();
  if (enc.encode(linha).length <= 75) return linha;

  let resultado = "";
  let atual = "";
  let contagem = 0;
  for (const char of linha) {
    const tamanho = enc.encode(char).length;
    if (contagem + tamanho > 74) {
      resultado += (resultado ? "\r\n " : "") + atual;
      atual = "";
      contagem = 0;
    }
    atual += char;
    contagem += tamanho;
  }
  resultado += (resultado ? "\r\n " : "") + atual;
  return resultado;
}

/** "2026-09-12" + "14:00" -> "20260912T140000" (hora local "flutuante", sem fuso — correto para um
 * compromisso presencial: cada calendário mostra a hora tal como foi marcada, sem conversão). */
function paraDataHoraICS(dataISO: string, horaHHMM: string) {
  const [ano, mes, dia] = dataISO.split("-");
  const [h, m] = horaHHMM.split(":");
  return `${ano}${mes}${dia}T${(h || "00").padStart(2, "0")}${(m || "00").padStart(2, "0")}00`;
}

function paraBase64(texto: string) {
  const bytes = new TextEncoder().encode(texto);
  let binario = "";
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario);
}

/** Gera o conteúdo de um convite .ics (METHOD:REQUEST) para o agendamento. */
function gerarConviteICS(
  ag: Agendamento,
  agendamentoId: string,
  emailCliente: string,
  organizador: { nome: string; email: string | null },
) {
  if (!ag.data || !ag.hora || !organizador.email) return null;

  const dtStart = paraDataHoraICS(ag.data, ag.hora);
  const dtEnd = paraDataHoraICS(ag.data, ag.hora_fim || ag.hora);
  const agora = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const nomeCliente = ag.cliente || "Cliente";
  const descricao = `Atendimento com ${organizador.nome}.`;

  const linhas = [
    "BEGIN:VCALENDAR",
    "PRODID:-//EstetiCalcHub//Lembrete de Atendimento//PT",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:agendamento-${agendamentoId}@estetichub`,
    `DTSTAMP:${agora}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escaparICS(ag.procedimento || "Atendimento")}`,
    ...(ag.ponto_atendimento ? [`LOCATION:${escaparICS(ag.ponto_atendimento)}`] : []),
    `DESCRIPTION:${escaparICS(descricao)}`,
    `ORGANIZER;CN=${escaparICS(organizador.nome)}:mailto:${organizador.email}`,
    `ATTENDEE;RSVP=TRUE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=${escaparICS(nomeCliente)}:mailto:${emailCliente}`,
    "STATUS:CONFIRMED",
    "SEQUENCE:0",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return linhas.map(dobrarLinhaICS).join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------
// Emails automáticos com modelo (Configurações → Mensagens automáticas)
// ---------------------------------------------------------------------------

/** Emails pós-atendimento: criados pela função agendar_emails_pos_atendimento(). */
const TIPOS_POS = new Set(["email_cuidados", "email_avaliacao", "email_retoque"]);

/** Textos por omissão — iguais aos de src/lib/mensagens.ts (há um teste que confirma). */
const EMAILS_PADRAO: Record<string, { assunto: string; texto: string }> = {
  email_confirmacao: {
    assunto: "Agendamento marcado — {procedimento} em {dia}",
    texto: "Olá, {cliente}! O seu agendamento ficou marcado: {procedimento}, dia {dia} às {hora}.\nLocal: {local}\n\nConfirmar presença: {link_confirmacao}",
  },
  email_cuidados: {
    assunto: "Cuidados depois de {procedimento}",
    texto: "Olá, {cliente}! Obrigada pela visita.\nPara o resultado de {procedimento} durar mais, nas próximas 24 a 48 horas:\n• evite molhar e tocar na zona tratada;\n• não aplique maquilhagem nem cremes na zona;\n• evite sol direto, sauna e piscina.\nSe notar alguma reação, responda a este email.",
  },
  email_avaliacao: {
    assunto: "Como correu o atendimento de {procedimento}?",
    texto: "Olá, {cliente}! Espero que tenha gostado do atendimento de {procedimento}.\nA sua opinião ajuda muito o meu trabalho. Pode deixar uma avaliação aqui (demora 1 minuto):\n{link_avaliacao}\nObrigada! {profissional}",
  },
  email_retoque: {
    assunto: "Está na altura do retoque de {procedimento}",
    texto: "Olá, {cliente}! Já passaram algumas semanas desde o atendimento de {procedimento} ({dia}).\nEstá na altura ideal para o retoque. Responda a este email para marcarmos.\nAté breve! {profissional}",
  },
};

type Modelo = { assunto: string | null; texto: string; ativo: boolean; link_avaliacao: string | null };

/** Igual a preencherModelo (src/lib/whatsapp.ts): linha com variável vazia desaparece. */
function preencherModelo(modelo: string, valores: Record<string, string>): string {
  const linhas = modelo.split("\n").flatMap((linha) => {
    let vazia = false;
    const preenchida = linha.replace(/\{(\w+)\}/g, (inteiro, chave: string) => {
      if (!(chave in valores)) return inteiro;
      const v = (valores[chave] ?? "").trim();
      if (!v) vazia = true;
      return v;
    });
    return vazia ? [] : [preenchida];
  });
  return linhas.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** "2026-11-21" → "21/11/2026" (sem depender do idioma do servidor). */
function dataPT(iso?: string | null) {
  if (!iso) return "";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

function valoresDoAgendamento(ag: Agendamento, profissional: string, linkAvaliacao: string | null) {
  return {
    cliente: String(ag.cliente ?? "").trim().split(/\s+/)[0] || "",
    procedimento: String(ag.procedimento ?? "").trim() || "atendimento",
    dia: dataPT(ag.data),
    hora: String(ag.hora ?? "").slice(0, 5),
    local: String(ag.ponto_atendimento ?? "").trim(),
    link_confirmacao: ag.confirmacao_token ? `${APP_URL}/confirmacao/${ag.confirmacao_token}` : "",
    profissional,
    link_avaliacao: String(linkAvaliacao ?? "").trim(),
  };
}

async function buscarModelo(usuarioId: string, tipo: string): Promise<Modelo | null> {
  const { data } = await admin
    .from("modelos_mensagem")
    .select("assunto, texto, ativo, link_avaliacao")
    .eq("usuario_id", usuarioId)
    .eq("tipo", tipo)
    .maybeSingle();
  return (data as Modelo) ?? null;
}

/**
 * Prepara um email pós-atendimento no momento do envio. Volta a confirmar
 * tudo: se a cliente faltou, recusou, se a profissional desligou o email, ou
 * (no retoque) se a cliente já marcou outra vez o mesmo procedimento, cancela.
 */
async function prepararPosAtendimento(
  linha: Fila,
  ag: Agendamento,
): Promise<{ cancelar: string } | { texto: string; assunto: string }> {
  if (ag.faltou) return { cancelar: "a cliente faltou" };
  if (ag.confirmacao_status === "recusado" || ag.confirmacao_status === "cancelado") {
    return { cancelar: "a cliente respondeu que não vinha" };
  }
  const tipo = String(linha.tipo);
  const modelo = await buscarModelo(linha.usuario_id, tipo);
  if (!modelo || !modelo.ativo) return { cancelar: "email desligado pela profissional" };

  if (tipo === "email_retoque") {
    if (!(Number(ag.retoque_dias) > 0)) return { cancelar: "retoque desligado nesta marcação" };
    let pedido = admin
      .from("agendamentos")
      .select("id")
      .eq("usuario_id", linha.usuario_id)
      .ilike("procedimento", String(ag.procedimento ?? ""))
      .gt("data", String(ag.data))
      .limit(1);
    pedido = ag.cliente_id ? pedido.eq("cliente_id", ag.cliente_id) : pedido.eq("cliente", String(ag.cliente ?? ""));
    const { data: outra } = await pedido;
    if (outra && outra.length) return { cancelar: "a cliente já tem nova marcação deste procedimento" };
  }
  if (tipo === "email_avaliacao" && modelo.texto.includes("{link_avaliacao}") && !modelo.link_avaliacao?.trim()) {
    return { cancelar: "sem link de avaliação" };
  }

  const organizador = await buscarOrganizador(linha.usuario_id);
  const valores = valoresDoAgendamento(ag, organizador.nome, modelo.link_avaliacao);
  return {
    texto: preencherModelo(modelo.texto, valores),
    assunto: preencherModelo(modelo.assunto || EMAILS_PADRAO[tipo]?.assunto || "Mensagem", valores),
  };
}

type ResultadoEnvio = "enviado" | "cancelado";

/** Processa um lote de um canal (email ou whatsapp). Devolve as contagens. */
async function processarCanal(
  canal: "email" | "whatsapp",
  enviar: (
    linha: Fila,
    ag: Agendamento,
    cli: NonNullable<Agendamento["clientes"]>,
    texto: string,
  ) => Promise<ResultadoEnvio>,
) {
  const contagem = { total: 0, enviados: 0, cancelados: 0, erros: 0 };

  const { data: lote, error } = await admin.rpc("reivindicar_notificacoes", {
    p_limite: LOTE,
    p_canal: canal,
  });
  if (error) throw new Error(`reivindicar_notificacoes(${canal}): ${error.message}`);

  const linhas = (lote ?? []) as Fila[];
  contagem.total = linhas.length;

  for (const linha of linhas) {
    try {
      const ag = await buscarAgendamento(linha.agendamento_id);
      if (!ag) {
        await finalizar(linha, { status: "cancelado", ultimo_erro: "agendamento não encontrado" });
        contagem.cancelados++;
        continue;
      }

      const cli = ag.clientes ?? {};
      if (cli.aceita_lembretes === false) {
        await finalizar(linha, { status: "cancelado", ultimo_erro: "cliente com opt-out" });
        contagem.cancelados++;
        continue;
      }

      // Lembretes de 1 dia / 1 hora: não saem se a cliente já respondeu "Não vou".
      const respondeuNaoVou = ag.confirmacao_status === "cancelado" || ag.confirmacao_status === "recusado";
      if ((linha.tipo ?? "lembrete") === "lembrete" && respondeuNaoVou) {
        await finalizar(linha, { status: "cancelado", ultimo_erro: "a cliente respondeu que não vinha" });
        contagem.cancelados++;
        continue;
      }

      let texto: string;
      if (TIPOS_POS.has(String(linha.tipo)) && !linha.mensagem?.trim()) {
        const preparado = await prepararPosAtendimento(linha, ag);
        if ("cancelar" in preparado) {
          await finalizar(linha, { status: "cancelado", ultimo_erro: preparado.cancelar });
          contagem.cancelados++;
          continue;
        }
        texto = preparado.texto;
        linha.assunto = preparado.assunto;
      } else {
        texto = linha.mensagem?.trim() || montarMensagem(ag, linha.antecedencia);
      }
      const resultado = await enviar(linha, ag, cli, texto);
      if (resultado === "cancelado") contagem.cancelados++;
      else contagem.enviados++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const desiste = linha.tentativas >= 3;
      await finalizar(linha, { status: desiste ? "falhou" : "erro", ultimo_erro: msg.slice(0, 500) });
      contagem.erros++;
      console.error(`fila ${linha.id} (${canal}):`, msg);
    }
  }

  return contagem;
}

/** O pedido traz o segredo certo no cabeçalho x-cron-secret? */
async function pedidoAutorizado(req: Request): Promise<boolean> {
  const recebido = req.headers.get("x-cron-secret") ?? "";
  if (!recebido) return false;
  if (ACEITAR_SEGREDO_ANTIGO && CRON_SECRET && recebido === CRON_SECRET) return true;
  const { data, error } = await admin.rpc("validar_segredo_cron", { p_segredo: recebido });
  if (error) console.error("validar_segredo_cron:", error.message);
  return !error && data === true;
}

Deno.serve(async (req) => {
  if (!(await pedidoAutorizado(req))) {
    return new Response("não autorizado", { status: 401 });
  }

  // Email de teste: { "teste_para": "...", "teste_usuario_id": "..." } envia UM
  // email com o mesmo remetente e formato dos lembretes, e não toca na fila
  // nem em nenhum dado. Usado só para confirmar a configuração da Resend.
  const pedido = await req.json().catch(() => ({})) as { teste_para?: string; teste_usuario_id?: string; teste_tipo?: string };
  if (pedido.teste_para) {
    const para = String(pedido.teste_para).trim();
    if (!para.includes("@")) {
      return new Response(JSON.stringify({ erro: "teste_para inválido" }), { status: 400 });
    }
    try {
      const profissional = pedido.teste_usuario_id
        ? await buscarOrganizador(pedido.teste_usuario_id)
        : { nome: "a sua profissional", email: null };

      // Teste de um email com modelo: usa o modelo guardado da profissional
      // (ou o texto por omissão) com uma marcação de exemplo.
      if (pedido.teste_tipo && EMAILS_PADRAO[pedido.teste_tipo]) {
        const tipo = pedido.teste_tipo;
        const modelo = pedido.teste_usuario_id ? await buscarModelo(pedido.teste_usuario_id, tipo) : null;
        const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        const exemplo: Agendamento = {
          cliente: "Ana Exemplo",
          procedimento: "Pestanas",
          data: amanha,
          hora: "10:00",
          ponto_atendimento: "Sala 1",
          confirmacao_token: "exemplo",
        };
        const valores = valoresDoAgendamento(exemplo, profissional.nome, modelo?.link_avaliacao || "https://g.page/r/exemplo");
        const assunto = `[Teste] ${preencherModelo(modelo?.assunto || EMAILS_PADRAO[tipo].assunto, valores)}`;
        const texto = preencherModelo(modelo?.texto || EMAILS_PADRAO[tipo].texto, valores);
        const id = await enviarEmail(para, assunto, texto, `${APP_URL}/opt-out`, null, profissional);
        return new Response(JSON.stringify({ teste: "enviado", tipo, id, modelo: modelo ? "guardado" : "por omissão" }), {
          headers: { "Content-Type": "application/json" },
        });
      }

      const id = await enviarEmail(
        para,
        "Teste: lembretes do EstetiCalcHub",
        "Olá! Este é um email de teste dos lembretes do EstetiCalcHub.\nSe o recebeste, o envio de lembretes por email está a funcionar.",
        `${APP_URL}/opt-out`,
        null,
        profissional,
      );
      return new Response(JSON.stringify({ teste: "enviado", id, de: FROM_EMAIL }), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (e) {
      return new Response(JSON.stringify({ teste: "falhou", erro: e instanceof Error ? e.message : String(e) }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  const resultado: Record<string, unknown> = {};

  resultado.email = await processarCanal("email", async (linha, ag, cli, texto) => {
    const email = (linha.destino || ag.email_cliente || cli.email || "").toString().trim();
    if (!email || !email.includes("@")) {
      await finalizar(linha, { status: "cancelado", ultimo_erro: "sem email válido" });
      return "cancelado";
    }
    const assunto = linha.assunto?.trim() || `Lembrete: ${ag.procedimento ?? "seu atendimento"}`;
    const optOutUrl = cli.opt_out_token
      ? `${APP_URL}/opt-out?token=${cli.opt_out_token}`
      : `${APP_URL}/opt-out`;

    const organizador = await buscarOrganizador(linha.usuario_id);
    // Convite de calendário só antes do atendimento (lembretes e confirmação).
    const conviteICS = TIPOS_POS.has(String(linha.tipo)) ? null : gerarConviteICS(ag, linha.agendamento_id, email, organizador);

    const providerId = await enviarEmail(email, assunto, texto, optOutUrl, conviteICS, organizador);
    await finalizar(linha, {
      status: "enviado",
      enviado_em: new Date().toISOString(),
      provider_id: providerId ?? null,
      destino: email,
      ultimo_erro: null,
    });
    return "enviado";
  }).catch((e) => ({ erro: e instanceof Error ? e.message : String(e) }));

  if (WHATSAPP_BOT_URL && BOT_SECRET) {
    resultado.whatsapp = await processarCanal("whatsapp", async (linha, ag, cli, texto) => {
      const telefone = (linha.destino || ag.telefone_cliente || cli.telefone || "").toString();
      const numeroLimpo = telefone.replace(/\D/g, "");
      if (!numeroLimpo) {
        await finalizar(linha, { status: "cancelado", ultimo_erro: "sem telefone válido" });
        return "cancelado";
      }
      await enviarWhatsapp(linha.usuario_id, numeroLimpo, texto);
      await finalizar(linha, {
        status: "enviado",
        enviado_em: new Date().toISOString(),
        destino: numeroLimpo,
        ultimo_erro: null,
      });
      return "enviado";
    }).catch((e) => ({ erro: e instanceof Error ? e.message : String(e) }));
  } else {
    resultado.whatsapp = "desativado (WHATSAPP_BOT_URL/BOT_SECRET não configurados)";
  }

  return new Response(JSON.stringify(resultado), {
    headers: { "Content-Type": "application/json" },
  });
});
