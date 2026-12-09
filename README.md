# RK Imports — CRM (gestão)

Sistema interno dos dois sócios: vendas, estoque (IMEI e quantidade), despesas, dashboard, auditoria e a seção **Loja Virtual**, que controla o que aparece no site.

- `index.html`, `app.js`, `styles.css` — CRM
- `store-admin.js` — seção Loja Virtual (produtos publicados, solicitações, categorias, banners, feedbacks, configurações, prévia)
- `config.js` — banco Supabase e `STORE_URL` (endereço do site da loja, que é outro projeto)
- `supabase/migrations/` — estrutura do banco, em ordem. Mudanças sempre como nova migração aditiva.
- `supabase/seed_vitrine_inicial.sql` — opcional: produtos iniciais da vitrine com "Consulte o valor"

## Ligação com o site
CRM e site são projetos separados, mas usam o **mesmo banco**. Por isso:
- publicar um produto aqui faz ele aparecer no site;
- registrar uma venda aqui atualiza a disponibilidade no site;
- o site nunca acessa custo, margem, IMEI, vendas ou clientes.

## Publicar
Vercel ou Netlify: importe este repositório, sem build, pasta de saída = raiz.
No Supabase → Authentication → URL Configuration, use o endereço do CRM como *Site URL* (os convites e a troca de senha caem aqui).

## Cálculos (inalterados)
- Total da venda = Σ (qtd × preço − desconto do item) − desconto geral
- Lucro bruto = total − Σ (qtd × custo)
- Lucro líquido estimado = lucro bruto − taxas de cartão − despesas do período
