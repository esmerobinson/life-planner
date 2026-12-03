import { useMemo } from "react";
import { byGoal, goalMonth, type GoalContext, type GoalMonthView } from "../../domain/goalsV2";
import type { ISODate } from "../../domain/types";
import { useGoalSources } from "../useGoalSources";
import { useHubData } from "../useHubData";

/**
 * Everything the goals v2 screens read, worked out once per change: the data, the goal context
 * (items, the journal while it opens here, the start month), items by goal, and each goal's month.
 */
export function useGoalsModel(today: ISODate) {
  const data = useHubData(today);
  const { sources, journal } = useGoalSources(data.items);
  const ctx: GoalContext = useMemo(
    () => ({ items: data.items, journal, start: data.goalsStart }),
    [data.items, journal, data.goalsStart],
  );
  const linked = useMemo(() => byGoal(data.items), [data.items]);
  const months = useMemo(
    () => new Map<string, GoalMonthView>(data.goals.map((g) => [g.id, goalMonth(g, ctx, today, linked.get(g.id) ?? [])])),
    [data.goals, ctx, linked, today],
  );
  return { ...data, sources, ctx, linked, months };
}
