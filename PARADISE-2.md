# Paradise 2.0

O catálogo ativo é store_documents da Paradise. A migração 202612220001_sales.sql exige o CMS e o registro do catálogo já instalados. Execute uma vez após o seed. As funções antigas de checkout do Supabase e a tabela orders não fazem parte deste fluxo.

## Operação

Em /admin, abra o editor e selecione Pedidos. Para On-Demand, informe o valor, o escopo e o prazo antes de enviar. O cliente aprova ou recusa em /minha-conta. Apenas pedidos pendentes podem abrir o checkout. O preço é fixado no registro do pedido. A página de retorno não confirma a compra. O histórico atualiza a cada 30 segundos ou pelo botão Atualizar.

## Ativação da Stripe

1. Habilite Pix e cartões na conta Stripe da Paradise e confira a disponibilidade do Pix na conta.
2. Em Stripe Workbench, crie o destino HTTPS https://paradisecom.netlify.app/.netlify/functions/pay para checkout.session.completed, checkout.session.async_payment_succeeded e checkout.session.expired.
3. No projeto paradisecom da Netlify, configure STRIPE_SECRET_KEY (produção `sk_live_...` ou teste `sk_test_...`), STRIPE_WEBHOOK_SECRET (segredo `whsec_...` do destino) e PARADISE_SERVICE_ROLE (chave secreta do Supabase da Paradise). Para testar com chave `sk_test_...`, defina também `STRIPE_TEST_MODE=true` (ao ir para produção com `sk_live_...`, remova `STRIPE_TEST_MODE`). Restrinja ao escopo de funções. Não use prefixo VITE nem grave chaves no Git. Publique novamente. O GET do destino retorna `{"ready":true,"mode":"test"|"live"}` quando configurado.
4. Confira os cenários de pagamento, recusa, expiração, duplicação e assinatura inválida. Em produção (`sk_live_...`), a função rejeita eventos de teste; em modo teste (`sk_test_...` + `STRIPE_TEST_MODE=true`), aceita apenas eventos de teste.

Sem os segredos, o pedido pode ser registrado e consultado via WhatsApp. Uma conversa não altera o status. Expiração requer novo pedido. Reembolso, disputa e entrega são acompanhados manualmente. O estoque controla disponibilidade na criação, sem baixa automática. MFA e CAPTCHA não foram ativados nesta etapa.

## IA Construtora de Sites On-Demand

1. Execute `supabase/migrations/202612260001_ai_projects.sql` no Supabase após `202612220001_sales.sql`. Ela cria `public.ai_projects`, `public.ai_usage_logs` e as RPCs `save_ai_project`, `link_ai_project_sale` e `record_ai_generation` (limite de 12 gerações por hora e até 25 projetos salvos por usuário).
2. A função `netlify/functions/ai-site-builder.mjs` (`/api/ai-site-builder`) usa o **Netlify AI Gateway** automaticamente com os SDKs oficiais `@google/genai` e `@anthropic-ai/sdk` (sem necessidade de configurar chaves no plano credit-based da Netlify após pelo menos um deploy em produção).
3. Variáveis opcionais na Netlify (escopo Functions): `AI_BUILDER_MODEL` para fixar um modelo específico, ou chaves próprias (`GEMINI_API_KEY` / `ANTHROPIC_API_KEY`) caso queira usar cobrança direta no provedor.
4. O endpoint exige sessão Supabase autenticada com e-mail confirmado, aplica rate limit distribuído no Postgres + rate limit por IP/domínio na Netlify Function e exibe prévia isolada (`iframe sandbox="allow-scripts"` + CSP restritiva).

Execute node --test tests/*.mjs e npm run build para validação local.
