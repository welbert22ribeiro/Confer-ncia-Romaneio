# Conferência de Romaneio

Aplicação web para importar romaneios Excel e realizar conferência de lotes por vagão, com acesso multiusuário e atualização em tempo real.

## Regras funcionais
- Os dados importados do romaneio são preservados no banco; as conferências ficam em registros separados.
- Status obrigatório: `VEIO` ou `NAO_VEIO`.
- Endereço obrigatório somente para `VEIO`; dispensado para `NAO_VEIO`.
- Data/hora é registrada pelo banco e o usuário vem da autenticação Supabase.
- Um lote recebe uma conferência ativa. Se dois usuários tentarem registrar o mesmo lote, o segundo recebe aviso em vez de sobrescrever o primeiro.
- Alterações geram histórico em `conference_audit`.
- A tela recebe alterações de conferência em tempo real.
- Perfis: `admin` (importa romaneios), `conferente` (confere lotes) e `consulta` (somente leitura).

## Stack
- React + TypeScript + Vite
- Supabase (Postgres, Auth, Realtime e Row Level Security)
- Leitura e validação de Excel no navegador.

## Configuração do Supabase
1. Execute `supabase/schema.sql` no SQL Editor.
2. Depois execute `supabase/002_auth_realtime.sql`.
3. No projeto Supabase, configure a URL e a chave pública nas variáveis de ambiente:
   - `VITE_SUPABASE_URL` = URL do projeto (sem `/rest/v1/`)
   - `VITE_SUPABASE_ANON_KEY` = Publishable key (ou chave anon pública legada)
4. Cadastre o primeiro usuário pela tela do aplicativo.
5. No SQL Editor, promova esse primeiro usuário a administrador, substituindo o e-mail:
   ```sql
   update public.profiles
   set role = 'admin'
   where id = (
     select id from auth.users
     where email = 'SEU_EMAIL_AQUI'
   );
   ```
6. Os demais usuários podem se cadastrar e recebem o papel `conferente` automaticamente. Para somente leitura, altere o papel para `consulta` no SQL Editor.

## Desenvolvimento
```bash
npm install
npm run dev
```

## Situação
A branch `integracao-supabase` contém a primeira implementação de autenticação, importação transacional e conferência multiusuário. Ela ainda precisa passar pelo build automatizado e por testes reais no Supabase antes de ser integrada à branch principal ou publicada.

**Nota:** os dados tabulares importados são mantidos no banco; o arquivo Excel binário original ainda não é armazenado como anexo.
