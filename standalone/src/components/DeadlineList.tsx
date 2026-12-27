import { ChevronRight } from "lucide-react";
import { deadlineLabel, formatShortDay } from "../lib/format";
import type { DeadlineItem } from "../lib/stats";

interface DeadlineListProps {
  items: DeadlineItem[];
  today: string;
  onOpen: (item: DeadlineItem) => void;
  limit?: number;
  compact?: boolean;
}

const STATE_LABEL: Record<DeadlineItem["state"], string> = {
  overdue: "Overdue",
  today: "Due today",
  soon: "Due soon",
  upcoming: "Upcoming",
};

export default function DeadlineList({ items, today, onOpen, limit, compact = false }: DeadlineListProps) {
  const visible = typeof limit === "number" ? items.slice(0, limit) : items;
  return (
    <div className={compact ? "deadline-list" : "deadline-list timeline-list"}>
      {visible.map((item) => {
        const day = formatShortDay(item.due);
        return (
          <button
            type="button"
            className={`deadline ${compact ? "" : "timeline"}`}
            key={`${item.key}-${item.id}-${item.kind}`}
            onClick={() => onOpen(item)}
            aria-label={`${item.title} — ${item.kind}, ${deadlineLabel(item.due, today)}`}
          >
            <span className="datebox" aria-hidden="true">
              {day.day}
              <small>{day.month}</small>
            </span>
            <span className="deadline-body">
              <strong>{item.title}</strong>
              <small>
                {item.kind} · {item.subtitle}
              </small>
            </span>
            <span className={`badge ${item.state === "overdue" ? "red" : item.state === "upcoming" ? "blue" : "amber"}`}>
              {STATE_LABEL[item.state]}
            </span>
            <ChevronRight size={17} aria-hidden="true" className="deadline-chevron" />
          </button>
        );
      })}
    </div>
  );
}
