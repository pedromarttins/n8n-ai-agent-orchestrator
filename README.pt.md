# Orquestrador Escalável de Agentes de IA com n8n & Redis

[![Stack](https://img.shields.io/badge/stack-n8n%20%7C%20Node.js%20%7C%20Redis%20%7C%20PostgreSQL%20%7C%20Docker-blue)](https://n8n.io)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

> [English](README.md) | **Português**

Um sistema de orquestração de agentes de IA multicanal em nível de produção, construído sobre o [n8n](https://n8n.io). Ele gerencia entrevistas de triagem estruturadas via WhatsApp, transcreve mensagens de voz, roteia a lógica por meio de um agente LLM com memória persistente e encaminha leads qualificados para uma equipe humana — tudo respaldado por filas Redis e persistência PostgreSQL.

---

## Impacto de Negócio

Esta arquitetura é baseada em uma implantação real que **reduziu o tempo de triagem manual de dias para minutos**. Ao automatizar a entrevista inicial, o sistema:

- **Qualifica leads 24/7** sem intervenção humana
- **Bufferiza mensagens em rápida sucessão** via filas Redis, evitando perda de contexto
- **Mantém o contexto da conversa** entre sessões via memória PostgreSQL
- **Cria automaticamente registros no CRM** com dados estruturados extraídos dos resumos da IA
- **Suporta entrada multimodal** — texto, áudio (transcrito via Whisper) e reações interativas

O resultado: especialistas humanos só atuam quando a IA já reuniu todos os fatos relevantes, os estruturou e avaliou a urgência.

---

## Visão Geral da Arquitetura

```
Mensagem WhatsApp (Webhook)
        │
        ▼
┌──────────────────┐
│  Porteira de      │  Redis: session_active:{user} (TTL 24h)
│  Sessão           │
└──────┬───────────┘
       │
       ▼
┌──────────────────┐
│  Roteador de      │  Texto / Áudio / Vídeo / Template
│  Mensagens        │
└──────┬───────────┘
       │
       ├── Texto ──► Lista Redis (buffer de mensagens, janela 40s)
       │               │
       │               ▼
       │           Verificação de Duplicação → Junção → Agente IA
       │
       ├── Áudio ──► Buscar Base64 → Transcrever (Whisper) → Agente IA
       │
       └── Template / Vídeo → NoOp (ignorado)
       
       ▼
┌──────────────────┐
│   Agente IA      │  GPT-4.1-mini + Ferramenta Think + Calculadora
│   (LangChain)    │  Memória PostgreSQL (janela de 50 mensagens)
└──────┬───────────┘
       │
       ▼
┌──────────────────┐
│ Roteador de       │  [ESCALAR_HUMANO] → Notificar Equipe + Criar Lead
│ Escalação         │  Caso contrário → Enviar Resposta + Indicador de Digitação
└──────────────────┘
```

---

## Por que Redis + PostgreSQL?

### Redis — Filas de Mensagens & Estado de Sessão

- **Buffer de mensagens**: Quando um usuário envia várias mensagens em rápida sucessão (comum em apps de mensagens), as listas Redis capturam todas elas. Uma janela de espera de 40 segundos as agrega antes do processamento, para que a IA veja o contexto completo em vez de mensagens fragmentadas.
- **Deduplicação**: O sistema verifica se a última mensagem enfileirada é igual à atual, evitando processamento duplicado causado por retentativas de webhook.
- **Gerenciamento de sessão**: Sessões ativas são armazenadas como chaves Redis com TTL de 24 horas. A ativação/desativação é controlada por reações do WhatsApp (👍 / ❤️), dando aos operadores um controle simples sem necessidade de dashboard.
- **Por que não um banco de dados?** Operações Redis são atômicas e em memória — crítico quando múltiplos webhooks disparam em milissegundos. O mecanismo de TTL também fornece expiração automática de sessão com zero lógica adicional.

### PostgreSQL — Persistência Estruturada

- **Memória de chat**: O backend de memória LangChain do agente IA armazena o histórico de conversas no PostgreSQL. Cada usuário recebe uma partição de memória isolada via `sessionKey`, com uma janela configurável de 50 mensagens. Isso sobrevive a reinicializações e deploys do n8n.
- **Estado de execução do workflow**: O próprio n8n usa PostgreSQL como banco de dados interno, armazenando histórico de execução, credenciais e versões de workflow.
- **Por que não Redis para memória?** O histórico de chat é predominantemente de append, consultado por usuário e deve sobreviver a reinicializações. O modelo relacional e a durabilidade em disco do PostgreSQL são um encaixe natural.

---

## Estrutura do Projeto

```
.
├── workflows/
│   └── legal-triage-automation.json   # Workflow n8n sanitizado
├── scripts/
│   ├── parse-lead-data.js             # Nó de Código: lógica de extração via regex
│   └── parse-lead-data.test.js        # Testes unitários do parser
├── docker-compose.yml                 # Stack completa: n8n + PostgreSQL + Redis
├── .env.example                       # Template de variáveis de ambiente
├── .gitignore
├── README.md                          # Versão em Inglês
└── README.pt.md                       # Este arquivo (Português)
```

---

## Início Rápido

### Pré-requisitos

- Docker & Docker Compose
- Uma chave de API OpenAI
- Uma instância Evolution API (gateway WhatsApp)

### 1. Clonar & Configurar

```bash
git clone https://github.com/seu-usuario/ai-agent-orchestrator.git
cd ai-agent-orchestrator

cp .env.example .env
# Edite .env com suas chaves de API e configurações
```

### 2. Iniciar a Stack

```bash
docker compose up -d
```

### 3. Importar o Workflow

1. Abra `http://localhost:5678` e faça login
2. Navegue para **Configurações → Credenciais** e configure:
   - OpenAI API
   - Redis (host: `redis`, senha do `.env`)
   - PostgreSQL (host: `postgres`, credenciais do `.env`)
   - Evolution API
3. Vá para **Workflows → Importar de Arquivo** e selecione `workflows/legal-triage-automation.json`
4. **Vincular credenciais**: O diálogo de importação solicitará que você mapeie credenciais existentes ou crie novas para cada serviço (OpenAI, Redis, PostgreSQL, Evolution API). Selecione as credenciais que você configurou no passo 2.
5. Ative o workflow

### 4. Executar Testes

```bash
node --test scripts/parse-lead-data.test.js
```

---

## Principais Nós do Workflow

| Nó | Tipo | Função |
|------|------|---------|
| Webhook - Trigger Received | Webhook | Recebe mensagens WhatsApp da Evolution API |
| Normalize Incoming Data | Set | Extrai e normaliza campos do payload |
| Is Incoming Message? | Switch | Filtra mensagens de eco (auto-enviadas) |
| Check Active Session | Redis GET | Verifica se o usuário tem sessão ativa |
| Gatekeeper | Switch | Roteia por frase de ativação ou sessão existente |
| Message Type Router | Switch | Ramifica por texto / áudio / vídeo / template |
| Push to Redis Queue | Redis PUSH | Bufferiza mensagens em lista por usuário |
| Wait (Message Buffer) | Wait | Janela de agregação de 40s |
| Deduplication Check | IF | Compara última mensagem enfileirada com a atual |
| Fetch Media as Base64 | Evolution API | Recupera áudio/vídeo como base64 |
| Transcribe Audio | OpenAI Whisper | Fala para texto via Whisper |
| AI Agent | LangChain Agent | GPT-4.1-mini com ferramentas Think + Calculator |
| Postgres Chat Memory | LangChain Memory | Persistência de conversa por usuário |
| Human Escalation Router | Switch | Detecta marcador `[ESCALAR_HUMANO]` |
| Send AI Response | Evolution API | Envia a resposta da IA via WhatsApp |
| Send Typing Indicator | Evolution API | Envia presença de "digitando..." |
| Parse Lead Data | Code (JS) | Extração via regex de campos estruturados |
| Create Lead in CRM | HTTP Request | POST dos dados parseados para CRM externo |
| Notify Internal Team | Evolution API | Encaminha escalação para número interno |

---

## Personalização

### Adaptando ao Seu Domínio

O workflow é agnóstico de domínio. A lógica de triagem jurídica vive inteiramente no prompt do sistema da IA (`AI_SYSTEM_PROMPT` no `.env`). Substitua-o pelo seu próprio roteiro de triagem e ajuste:

1. **Gatilho de escalação**: Altere `[ESCALAR_HUMANO]` para qualquer marcador que seu prompt usar
2. **Mapeamento de campos do CRM**: Modifique os padrões regex em `parse-lead-data.js` e o corpo da requisição HTTP do CRM
3. **Janela de buffer**: Ajuste o nó `Wait` de 40s para corresponder à velocidade de digitação dos seus usuários
4. **TTL de sessão**: Altere a expiração de 24h da chave Redis para a duração desejada

### Adicionando Canais

O gatilho baseado em webhook é agnóstico de canal. Embora a implementação atual use Evolution API (WhatsApp), você pode:

- Adicionar um gatilho webhook do Telegram em paralelo
- Roteirar mensagens recebidas pela mesma porteira de sessão e roteador de mensagens
- O agente IA e o pipeline de CRM permanecem inalterados

---

## Destaques Técnicos

- **Processamento idempotente de mensagens**: Deduplicação via comparação em lista Redis garante que retentativas de webhook não causem respostas duplicadas
- **Tratamento elegante de áudio**: Mensagens de áudio são buscadas via Evolution API, convertidas de base64, transcritas via Whisper e encaminhadas pelo mesmo caminho do agente IA que as mensagens de texto
- **Ciclo de vida de sessão por reações**: Operadores podem ativar (👍) ou desativar (❤️) sessões diretamente do WhatsApp sem um dashboard separado
- **Expiração de sessão sem configuração**: TTL do Redis limpa automaticamente sessões inativas após 24 horas

---

## Stack

| Componente | Tecnologia | Função |
|-----------|-----------|------|
| Orquestrador | [n8n](https://n8n.io) | Automação de workflow e integração |
| Modelo de IA | OpenAI GPT-4.1-mini | Agente conversacional |
| Transcrição | OpenAI Whisper | Fala para texto |
| Fila / Cache | Redis 7 | Buffer de mensagens e estado de sessão |
| Memória / BD | PostgreSQL 16 | Memória de chat e estado de execução |
| Mensageria | Evolution API | Gateway WhatsApp |
| Runtime | Node.js | Nós de código personalizados |
| Infraestrutura | Docker Compose | Desenvolvimento local e deployment |

---

## Licença

MIT — veja [LICENSE](LICENSE) para detalhes.

---

*Este projeto é uma versão sanitizada e pronta para portfólio de um sistema em produção que processa milhares de conversas automatizadas por mês.*
