// Numeric IDs stay stable for scripts and saved JSON; the interface uses these names.
export const stages = [
  { id: 1, name: 'Confidence', alias: 'confidence', description: 'AI opinion; no web search', available: true },
  { id: 2, name: 'Web Check', alias: 'web', description: 'Compare statements with web sources', available: true },
  { id: 3, name: 'Code & Math', alias: 'code', description: 'Web check plus code runs and calculations', available: true },
  { id: 4, name: 'Web App', alias: 'app', description: 'Local browser interface; launch with --web', available: false },
  { id: 5, name: 'Consistency', alias: 'consistency', description: 'Optional switch alongside any check; compares two AI reviews', available: false, implemented: true }
];
export const availableStages = stages.filter(stage => stage.available);
export const stageName = id => stages.find(stage => stage.id === id)?.name ?? 'Unknown mode';
export function parseStage(value) {
  const text = String(value).trim().toLowerCase();
  return availableStages.find(stage => [String(stage.id), stage.alias, stage.name.toLowerCase()].includes(text))?.id;
}
