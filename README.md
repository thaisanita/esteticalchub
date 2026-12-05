# EstetiCalcHub

Aplicação web de gestão para profissionais de estética e micropigmentação: agenda, clientes, finanças e lembretes automáticos, num só sítio.

🔗 **[esteticalchub.pt](https://esteticalchub.pt)**

## Funcionalidades
- Agenda de marcações com vista de calendário
- Registo de clientes e procedimentos
- Controlo financeiro: fechamentos, custos, pagamentos e relatórios
- Metas mensais de faturação com acompanhamento de progresso
- Lembretes automáticos por email e WhatsApp, com confirmação de presença por link
- Pagamentos com Stripe
- Login com Google

## Stack
React · TypeScript · Vite · React Router · Tailwind CSS · shadcn/ui · Supabase (PostgreSQL, Auth, RLS, Edge Functions) · Vercel

## Segurança
Todas as tabelas com dados de utilizadoras têm Row Level Security: cada profissional só acede aos próprios dados. As páginas públicas de confirmação usam funções RPC com token, sem expor a base de dados.

## Correr localmente
1. `npm install`
2. Copiar `.env.example` para `.env` e preencher com as chaves do Supabase
3. `npm run dev`

## Capturas de ecrã
_Em breve._

## Autora
Thais Marinho — [esteticalchub.pt](https://esteticalchub.pt)
