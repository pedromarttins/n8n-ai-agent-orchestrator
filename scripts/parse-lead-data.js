/**
 * Parse Lead Data — n8n Code Node
 *
 * Extracts structured lead information from the AI agent's escalation summary.
 * The AI outputs a markdown-formatted template when the triage is complete:
 *
 *   [ESCALATE_HUMAN]
 *   * **Client:** [Name]
 *   * **Phone:** [Number]
 *   * **Location:** [City/State]
 *   * **Profile:** [Individual/Company]
 *   * **Area:** [Legal area]
 *   * **Summary:** [Chronological summary]
 *   * **Urgency:** [High/Low]
 *   [END_SUMMARY]
 *
 * This script parses those fields using regex and formats them for CRM ingestion.
 *
 * @param {Object} $input — n8n input object; expects first item to contain the AI output
 * @returns {Array<{ json: Object }>} — structured lead data
 */

const item = {};

// Resolve input from multiple possible paths (AI Agent output or raw webhook payload)
const texto =
  $input.first().json.output ||
  $input.first().json.data?.message?.conversation ||
  '';

// Extract structured fields via regex
const cliente   = texto.match(/- \*\*Client:\*\*\s*(.*)/);
const telefone  = texto.match(/- \*\*Phone:\*\*\s*(.*)/);
const local     = texto.match(/- \*\*Location:\*\*\s*(.*)/);
const perfil    = texto.match(/- \*\*Profile:\*\*\s*(.*)/);
const area      = texto.match(/- \*\*Area:\*\*\s*(.*)/);
const resumo    = texto.match(/- \*\*Summary:\*\*\s*(.*)/);
const urgencia  = texto.match(/- \*\*Urgency:\*\*\s*(.*)/);

item.Client   = cliente  ? cliente[1].trim()  : null;
item.Phone    = telefone ? telefone[1].trim() : null;
item.Location = local    ? local[1].trim()    : null;
item.Profile  = perfil   ? perfil[1].trim()   : null;
item.Area     = area     ? area[1].trim()     : null;
item.Summary  = resumo   ? resumo[1].trim()   : null;
item.Urgency  = urgencia ? urgencia[1].trim() : null;

// Build a combined observation field for CRM status detail
item.obs = [
  `Urgency: ${item.Urgency}`,
  `Specialty: ${item.Area}`,
  `Location: ${item.Location}`,
  `Summary:`,
  item.Summary,
].join('\n');

return [{ json: item }];
