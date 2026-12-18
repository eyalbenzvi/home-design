import { toISODate } from './calc';
import { evaluateRules, type Alert } from './rules';
import type { AppState } from '../store/store';

export function currentAlerts(state: Pick<AppState, 'project' | 'rules'>, today = toISODate(new Date())): Alert[] {
  return evaluateRules(state.project, state.rules, today);
}
