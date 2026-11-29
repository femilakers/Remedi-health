// Reads a JSON array (daily consumption) from stdin and prints the browser engine's forecast.
// Used by forecast-service tests to keep the Python and TypeScript engines in agreement.
import { forecastDemand } from '@/domain/forecasting';

let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify(forecastDemand(JSON.parse(input) as number[])));
});
