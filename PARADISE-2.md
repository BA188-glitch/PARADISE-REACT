# Paradise 2.0

O catálogo ativo é store_documents da Paradise. A migração 202612220001_sales.sql exige o CMS e o registro do catálogo já instalados. Execute uma vez após o seed. As funções antigas de checkout do Supabase e a tabela orders não fazem parte deste fluxo.

## Operação

Em /admin, abra o editor e selecione Pedidos. Para On-Demand, informe o valor, o escopo e o prazo antes de enviar. O cliente aprova ou recusa em /minha-conta. Apenas pedidos pendentes podem abrir o checkout. O preço é fixado no registro do pedido. A página de retorno não confirma a compra. O histórico atualiza a cada 30 segundos ou pelo botão Atualizar.

## Ativação da Stripe

1. Habilite Pix e cartões na conta Stripe da Paradise e confira a disponibilidade do Pix na conta.
2. Em Stripe Workbench, crie o destino HTTPS https://paradisecom.netlify.app/.netlify/functions/pay para checkout.session.completed, checkout.session.async_payment_succeeded e checkout.session.expired.
3. No projeto paradisecom da Netlify, configure STRIPE_SECRET_KEY (produção), STRIPE_WEBHOOK_SECRET (segredo do destino) e PARADISE_SERVICE_ROLE (chave secreta do Supabase da Paradise). Restrinja ao ambiente de produção e às funções. Não use prefixo VITE nem grave chaves no Git. Publique novamente. O GET do destino retorna ready apenas para indicar presença da configuração.
4. Confira em ambiente isolado os cenários de pagamento, recusa, expiração, duplicação e assinatura inválida. A função de produção rejeita eventos de teste. Para homologação use banco, domínio e chaves separados e ajuste a validação de ambiente na cópia isolada.

Sem os segredos, o pedido pode ser registrado e consultado via WhatsApp. Uma conversa não altera o status. Expiração requer novo pedido. Reembolso, disputa e entrega são acompanhados manualmente. O estoque controla disponibilidade na criação, sem baixa automática. MFA e CAPTCHA não foram ativados nesta etapa.

Execute node --test tests/*.mjs e npm run build para validação local.
