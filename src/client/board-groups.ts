import { weekRangeLabel } from "@/lib/weekly";

type GroupedBoard = {
  id: string;
  title: string;
  weekOf?: string | null;
  project?: { name: string; workspace: { name: string } } | null;
};

export type BoardGroup = { label: string; boards: { id: string; label: string }[] };

/**
 * Boards for a picker, grouped by "Workspace › Project" (boards outside one under "Other
 * Boards"), groups and boards sorted by name. Weekly boards' labels say which week. `skipId`
 * leaves one board out (e.g. the one cards are moving from).
 */
export function boardGroups(boards: readonly GroupedBoard[], skipId?: string): BoardGroup[] {
  const byGroup = new Map<string, BoardGroup>();
  for (const b of boards) {
    if (b.id === skipId) continue;
    const label = b.project ? `${b.project.workspace.name} › ${b.project.name}` : "Other Boards";
    const group = byGroup.get(label) ?? { label, boards: [] };
    group.boards.push({
      id: b.id,
      label: b.weekOf ? `${b.title} (${weekRangeLabel(b.weekOf)})` : b.title,
    });
    byGroup.set(label, group);
  }
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  return [...byGroup.values()].map((g) => ({ ...g, boards: g.boards.sort(byLabel) })).sort(byLabel);
}
