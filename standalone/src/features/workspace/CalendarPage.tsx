import { CalendarDays, Plus } from "lucide-react";
import DeadlineList from "../../components/DeadlineList";
import type { DeadlineItem } from "../../lib/stats";
import type { PageKey } from "./types";

interface CalendarPageProps {
  upcoming: DeadlineItem[];
  today: string;
  onOpenDeadline: (item: DeadlineItem) => void;
  onAddTask: () => void;
  onNavigate: (page: PageKey) => void;
}

export default function CalendarPage({
  upcoming,
  today,
  onOpenDeadline,
  onAddTask,
  onNavigate,
}: CalendarPageProps) {
  return (
    <>
      <div className="pageheading">
        <div>
          <h1>Deadlines</h1>
          <p>All outstanding dates in one place, sorted soonest first.</p>
        </div>
        <button className="primary" type="button" onClick={onAddTask}>
          <Plus size={18} aria-hidden="true" />
          Add task or deadline
        </button>
      </div>

      <section className="panel" aria-labelledby="timeline-title">
        <div className="panelhead">
          <div>
            <h2 id="timeline-title">Deadline timeline</h2>
            <p>Open applications, tasks, documents, scholarships and planned expenses</p>
          </div>
          <span className="muted">{upcoming.length} outstanding</span>
        </div>
        {upcoming.length > 0 ? (
          <DeadlineList items={upcoming} today={today} onOpen={onOpenDeadline} />
        ) : (
          <div className="panel-empty calendar-empty">
            <CalendarDays size={28} aria-hidden="true" />
            <h3>No outstanding deadlines</h3>
            <p>Add dates to applications, tasks or documents and they will appear here automatically.</p>
            <button className="secondary" type="button" onClick={() => onNavigate("applications")}>
              Go to applications
            </button>
          </div>
        )}
      </section>
    </>
  );
}
