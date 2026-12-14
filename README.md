# Conferência de Romaneio

Aplicação web para importar romaneios Excel e realizar conferência de lotes por vagão, com acesso multiusuário e atualização em tempo real.

## Estrutura do romaneio validada
Amostra recebida em 14/12/2026:
- 353 registros
- 16 vagões
- 353 lotes distintos
- 32 materiais
- Colunas: Nota Fiscal, Vagão, Lote, Peso, Descr Material, Material, Cidade
- Nenhum campo vazio ou lote duplicado na amostra.

## Regras funcionais
- O Excel original é preservado; os registros importados são vinculados a uma importação (romaneio).
- A conferência é registrada separadamente do dado original.
- Status obrigatório: `VEIO` ou `NAO_VEIO`.
- Endereço obrigatório somente para `VEIO`; dispensado para `NAO_VEIO`.
- Data/hora e usuário são gerados no servidor/autenticação, não pelo relógio do navegador.
- Um lote não pode receber duas conferências ativas simultâneas. Conflitos devem ser informados, nunca sobrescritos silenciosamente.
- Alterações devem gerar histórico auditável.
- A interface deve refletir mudanças em tempo real em todos os clientes autorizados.

## Stack planejada
- React + TypeScript + Vite
- Supabase (Postgres, Auth, Realtime e Row Level Security)
- Leitura de Excel no navegador com validação de cabeçalhos e linhas antes da gravação.

## Configuração
1. Criar um projeto Supabase.
2. Executar `supabase/schema.sql` no SQL Editor.
3. Configurar `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` no ambiente.
4. Instalar dependências com `npm install` e iniciar com `npm run dev`.

**Atenção:** a aplicação não deve ser considerada pronta para produção até configurar o Supabase, autenticação, políticas RLS, backups e validar importação/conferência com usuários simultâneos.
