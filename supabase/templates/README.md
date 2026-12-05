# Emails de autenticação (Supabase Auth) em português

Estes ficheiros são os textos dos emails que o Supabase envia às profissionais
(confirmar registo, recuperar palavra-passe, etc.). Num projeto alojado no
Supabase, não são lidos daqui: é preciso colá-los no Dashboard. Ficam no
repositório para haver uma cópia e um histórico.

A app usa hoje só dois: **Confirm signup** (registo) e **Reset password**
(recuperar palavra-passe). Os outros ficam traduzidos para o caso de virem a
ser usados.

## 1. Ligar o envio pela Resend (obrigatório)

Com o serviço de email que vem com o Supabase, os emails **só chegam a
endereços da equipa do projeto** e no máximo 2 por hora. Uma profissional nova
não recebe a confirmação do registo. Para resolver, usar a Resend (o domínio
esteticalchub.pt já está verificado lá):

Dashboard → **Authentication** → **Emails** → separador **SMTP Settings** →
ligar **Enable Custom SMTP**:

| Campo | Valor |
|---|---|
| Sender email | `conta@esteticalchub.pt` |
| Sender name | `EstetiCalcHub` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | uma chave de API da Resend (criar uma só para isto, com permissão "Sending access") |

Depois de guardar, o Supabase põe um limite de 30 emails por hora. Pode
mudar-se em **Authentication** → **Rate Limits**.

## 2. Prazo dos links (24 horas)

Dashboard → **Authentication** → **Sign In / Providers** → **Email** →
**Email OTP Expiration** → `86400` (segundos = 24 horas, o máximo permitido)
→ **Save**.

Os textos dizem "válido durante 24 horas", por isso mudar este valor ao
mesmo tempo que os templates.

## 3. Templates

Dashboard → **Authentication** → **Emails** → separador **Templates**. Em cada
um, trocar o assunto e colar o conteúdo do ficheiro no campo do corpo
(Source):

| Template no Dashboard | Assunto | Ficheiro |
|---|---|---|
| Confirm signup | Confirma o teu email no EstetiCalcHub | `confirmacao.html` |
| Reset password | Recuperar a palavra-passe do EstetiCalcHub | `recuperar-password.html` |
| Magic link | O teu link para entrar no EstetiCalcHub | `magic-link.html` |
| Change email address | Confirma o novo email da tua conta EstetiCalcHub | `mudar-email.html` |
| Invite user | Tens um convite para o EstetiCalcHub | `convite.html` |
| Reauthentication | O teu código de confirmação do EstetiCalcHub | `reautenticacao.html` |

As marcas `{{ .ConfirmationURL }}`, `{{ .Email }}`, `{{ .NewEmail }}` e
`{{ .Token }}` são preenchidas pelo Supabase: não mudar.
