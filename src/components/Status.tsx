const LABELS: Record<string, string> = { active: "In progress", recovered: "Recovered", lost: "Lost", canceled: "Voided" };
export function StatusPill({ status }: { status: string }) {
  return <span className={`pill ${status}`}>{LABELS[status] ?? status}</span>;
}

const CATS: Record<string, string> = {
  soft: "Bank hiccup",
  funds: "Insufficient funds",
  card_update: "Card expired or wrong",
  customer_action: "Needs customer to confirm",
  hard: "Card blocked",
};
export function categoryLabel(c: string) {
  return CATS[c] ?? c;
}
