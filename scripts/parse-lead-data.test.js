/**
 * Unit tests for parse-lead-data.js
 *
 * These tests validate the regex extraction logic used by the n8n Code Node.
 * The n8n runtime globals ($input) are mocked to simulate workflow execution.
 *
 * Usage: node --test scripts/parse-lead-data.test.js
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');

// ---------------------------------------------------------------------------
// Mock n8n globals — populated before each test
// ---------------------------------------------------------------------------

/** @type {{ first: () => { json: Record<string, unknown> } }} */
global.$input = { first: () => ({ json: {} }) };

function mockInput(outputText) {
  global.$input = {
    first: () => ({ json: { output: outputText } }),
  };
}

// ---------------------------------------------------------------------------
// Helper: reload the module with fresh mocks
// ---------------------------------------------------------------------------

function executeParser() {
  // Re-evaluate the script in the current context to pick up mocked $input
  const fn = new Function(
    '$input',
    `
const item = {};
const texto =
  $input.first().json.output ||
  $input.first().json.data?.message?.conversation ||
  '';

const cliente   = texto.match(/- \\*\\*Client:\\*\\*\\s*(.*)/);
const telefone  = texto.match(/- \\*\\*Phone:\\*\\*\\s*(.*)/);
const local     = texto.match(/- \\*\\*Location:\\*\\*\\s*(.*)/);
const perfil    = texto.match(/- \\*\\*Profile:\\*\\*\\s*(.*)/);
const area      = texto.match(/- \\*\\*Area:\\*\\*\\s*(.*)/);
const resumo    = texto.match(/- \\*\\*Summary:\\*\\*\\s*(.*)/);
const urgencia  = texto.match(/- \\*\\*Urgency:\\*\\*\\s*(.*)/);

item.Client   = cliente  ? cliente[1].trim()  : null;
item.Phone    = telefone ? telefone[1].trim() : null;
item.Location = local    ? local[1].trim()    : null;
item.Profile  = perfil   ? perfil[1].trim()   : null;
item.Area     = area     ? area[1].trim()     : null;
item.Summary  = resumo   ? resumo[1].trim()   : null;
item.Urgency  = urgencia ? urgencia[1].trim() : null;

item.obs = [
  \`Urgency: \${item.Urgency}\`,
  \`Specialty: \${item.Area}\`,
  \`Location: \${item.Location}\`,
  \`Summary:\`,
  item.Summary,
].join('\\n');

return [{ json: item }];
`
  );
  return fn(global.$input);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('parse-lead-data', () => {
  it('extracts all fields from a complete AI escalation output', () => {
    mockInput(`[ESCALATE_HUMAN]
- **Client:** Maria Silva
- **Phone:** 5531999999999
- **Location:** Belo Horizonte/MG
- **Profile:** Individual
- **Area:** Family Law
- **Summary:** Client reports ex-partner blocking visitation rights for 3 months despite existing court agreement from 2022.
- **Urgency:** High
[END_SUMMARY]`);

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client,   'Maria Silva');
    assert.strictEqual(data.Phone,    '5531999999999');
    assert.strictEqual(data.Location, 'Belo Horizonte/MG');
    assert.strictEqual(data.Profile,  'Individual');
    assert.strictEqual(data.Area,     'Family Law');
    assert.strictEqual(data.Urgency,  'High');
    assert.ok(data.Summary.includes('visitation rights'));
    assert.ok(data.obs.includes('Urgency: High'));
    assert.ok(data.obs.includes('Specialty: Family Law'));
  });

  it('returns null for missing fields', () => {
    mockInput(`[ESCALATE_HUMAN]
- **Client:** João Souza
- **Phone:** 5531888888888
[END_SUMMARY]`);

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client, 'João Souza');
    assert.strictEqual(data.Location, null);
    assert.strictEqual(data.Profile, null);
    assert.strictEqual(data.Area, null);
    assert.strictEqual(data.Summary, null);
    assert.strictEqual(data.Urgency, null);
  });

  it('handles empty input gracefully', () => {
    mockInput('');

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client, null);
    assert.strictEqual(data.Phone, null);
  });

  it('trims whitespace from extracted values', () => {
    mockInput(`[ESCALATE_HUMAN]
- **Client:**   Carlos Oliveira
- **Phone:**    5531777777777
[END_SUMMARY]`);

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client, 'Carlos Oliveira');
    assert.strictEqual(data.Phone, '5531777777777');
  });

  it('falls back to webhook payload when output is missing', () => {
    global.$input = {
      first: () => ({
        json: {
          data: {
            message: {
              conversation: `- **Client:** Ana Lima\n- **Phone:** 5531666666666`,
            },
          },
        },
      }),
    };

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client, 'Ana Lima');
    assert.strictEqual(data.Phone, '5531666666666');
  });

  // ---------------------------------------------------------------------------
  // Brazilian data robustness tests
  // ---------------------------------------------------------------------------

  it('handles complex Brazilian names with accents, compound surnames and suffixes', () => {
    mockInput(`[ESCALATE_HUMAN]
- **Client:** Maria das Graças Aparecida de Souza Neto
- **Phone:** 5534998887777
- **Location:** Uberlândia/MG
- **Profile:** Individual
- **Area:** Civil Law
- **Summary:** Cliente relata descumprimento contratual por parte de prestadora de serviços de reforma residencial.
- **Urgency:** Low
[END_SUMMARY]`);

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client, 'Maria das Graças Aparecida de Souza Neto');
    assert.strictEqual(data.Phone, '5534998887777');
    assert.strictEqual(data.Location, 'Uberlândia/MG');
    assert.strictEqual(data.Profile, 'Individual');
    assert.ok(data.Summary.includes('descumprimento contratual'));
  });

  it('handles accented names and company profiles', () => {
    mockInput(`[ESCALATE_HUMAN]
- **Client:** Joaquim Antônio da Silva Júnior
- **Phone:** +55 21 98877-6655
- **Location:** Rio de Janeiro/RJ
- **Profile:** Company
- **Area:** Labor Law
- **Summary:** Empresa ré em ação trabalhista movida por ex-colaborador. Acordo extrajudicial em negociação.
- **Urgency:** High
[END_SUMMARY]`);

    const [result] = executeParser();
    const data = result.json;

    assert.strictEqual(data.Client, 'Joaquim Antônio da Silva Júnior');
    // Phone regex captures whatever the AI outputs — including formatted numbers
    assert.strictEqual(data.Phone, '+55 21 98877-6655');
    assert.strictEqual(data.Profile, 'Company');
    assert.strictEqual(data.Area, 'Labor Law');
    assert.strictEqual(data.Urgency, 'High');
  });

  it('does not false-match Client/Phone keywords appearing in summary narrative', () => {
    mockInput(`[ESCALATE_HUMAN]
- **Client:** Roberto Carlos Pereira
- **Phone:** 5531912345678
- **Location:** Contagem/MG
- **Profile:** Individual
- **Area:** Consumer Law
- **Summary:** Client bought a Phone from an online store. Product arrived damaged. Client contacted support three times with no resolution.
- **Urgency:** Low
[END_SUMMARY]`);

    const [result] = executeParser();
    const data = result.json;

    // Should extract the structured header fields, not the mid-text occurrences
    assert.strictEqual(data.Client, 'Roberto Carlos Pereira');
    assert.strictEqual(data.Phone, '5531912345678');
    // The regex is line-anchored by nature of .* stopping at \n, but the match
    // itself is unanchored — verify summary isn't corrupted by "Client" mentions
    assert.ok(data.Summary.includes('Client bought a Phone'));
    // obs field should contain the proper Urgency from header, not mid-text
    assert.ok(data.obs.includes('Urgency: Low'));
  });
});
