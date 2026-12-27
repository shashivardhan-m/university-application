import {
  ArrowUpRight,
  Award,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  FolderOpen,
  GraduationCap,
  Plus,
  Wallet,
} from "lucide-react";
import DeadlineList from "../../components/DeadlineList";
import { formatMoney } from "../../lib/format";
import type { Workspace } from "../../lib/schema";
import { buildDashboard, buildUpcoming, type DeadlineItem, type MoneyTotal } from "../../lib/stats";
import type { PageKey } from "./types";

interface OverviewPageProps {
  workspace: Workspace;
  today: string;
  saving: boolean;
  onNavigate: (page: PageKey) => void;
  onAddApplication: () => void;
  onLoadSample: () => void;
  onOpenDeadline: (item: DeadlineItem) => void;
  onOpenApplication: (applicationId: string) => void;
}

function Totals({ totals, empty }: { totals: MoneyTotal[]; empty: string }) {
  if (totals.length === 0) return <span className="money-empty">{empty}</span>;
  return (
    <div className="money-chips">
      {totals.map((total) => (
        <span className="money-chip" key={total.currency}>
          {formatMoney(total.amount, total.currency)}
        </span>
      ))}
    </div>
  );
}

export default function OverviewPage({
  workspace,
  today,
  saving,
  onNavigate,
  onAddApplication,
  onLoadSample,
  onOpenDeadline,
  onOpenApplication,
}: OverviewPageProps) {
  const stats = buildDashboard(workspace, today);
  const upcoming = buildUpcoming(workspace, today);

  const statCards = [
    {
      label: "Applications",
      value: String(stats.applicationTotal),
      detail: "Universities tracked",
      icon: GraduationCap,
      tone: "blue",
    },
    {
      label: "Submitted",
      value: String(stats.submittedOrBeyond),
      detail: `${stats.activeApplications} still in preparation`,
      icon: ArrowUpRight,
      tone: "green",
    },
    {
      label: "Open deadlines",
      value: String(stats.openDeadlines),
      detail:
        stats.overdue > 0
          ? `${stats.overdue} overdue · ${stats.dueSoon} due within 14 days`
          : `${stats.dueSoon} due within 14 days`,
      icon: Clock,
      tone: stats.overdue > 0 ? "red" : "amber",
    },
    {
      label: "Task progress",
      value: `${stats.taskProgress}%`,
      detail: `${stats.taskCompleted} of ${stats.taskTotal} complete`,
      icon: CheckCircle2,
      tone: "violet",
    },
  ] as const;

  return (
    <>
      <div className="pageheading">
        <div>
          <div className="eyebrow">{workspace.profile.target || "Your graduate journey"}</div>
          <h1>Application overview</h1>
          <p>Stay on top of every step, from shortlist to admission.</p>
        </div>
        <button className="primary" type="button" onClick={onAddApplication}>
          <Plus size={18} aria-hidden="true" />
          Add application
        </button>
      </div>

      <div className="stats" aria-label="Workspace summary">
        {statCards.map(({ label, value, detail, icon: Icon, tone }) => (
          <div className="stat" key={label}>
            <div className="stathead">
              <span>{label}</span>
              <div className={`staticon tone-${tone}`} aria-hidden="true">
                <Icon size={19} />
              </div>
            </div>
            <strong>{value}</strong>
            <small>{detail}</small>
          </div>
        ))}
      </div>

      {workspace.applications.length === 0 && (
        <section className="welcome" aria-labelledby="welcome-title">
          <div>
            <h2 id="welcome-title">Build your shortlist</h2>
            <p>
              Add your first university or start with an editable planning shortlist. Sample entries are fictional and
              contain no verified admission requirements.
            </p>
          </div>
          <button className="secondary" type="button" disabled={saving} onClick={onLoadSample}>
            Load planning shortlist
          </button>
        </section>
      )}

      <div className="dashgrid">
        <section className="panel" aria-labelledby="pipeline-title">
          <div className="panelhead">
            <div>
              <h2 id="pipeline-title">Application pipeline</h2>
              <p>Your current admissions progress</p>
            </div>
            <button className="textbtn" type="button" onClick={() => onNavigate("applications")}>
              View all <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          {stats.pipeline.length > 0 ? (
            <div className="pipeline">
              {stats.pipeline.map((row) => (
                <div className="pipelinebar" key={row.status}>
                  <div>
                    <span>{row.status}</span>
                    <strong>
                      {row.count} · {row.percent}%
                    </strong>
                  </div>
                  <div className="track" aria-hidden="true">
                    <div style={{ width: `${row.percent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="panel-empty">
              <p>No applications yet. Your pipeline appears here after you add a university.</p>
            </div>
          )}
        </section>

        <section className="panel" aria-labelledby="deadlines-title">
          <div className="panelhead">
            <div>
              <h2 id="deadlines-title">Upcoming deadlines</h2>
              <p>Prioritize what is next</p>
            </div>
            <button className="textbtn" type="button" onClick={() => onNavigate("calendar")}>
              View all <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          {upcoming.length > 0 ? (
            <DeadlineList items={upcoming} today={today} onOpen={onOpenDeadline} limit={5} compact />
          ) : (
            <div className="panel-empty">
              <p>No deadlines set. Add dates to applications, tasks, documents or scholarships.</p>
            </div>
          )}
        </section>
      </div>

      <div className="dashgrid">
        <section className="panel" aria-labelledby="money-title">
          <div className="panelhead">
            <div>
              <h2 id="money-title">Money & funding</h2>
              <p>Totals are shown separately for each currency and never converted</p>
            </div>
            <button className="textbtn" type="button" onClick={() => onNavigate("expenses")}>
              Expenses <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          <dl className="money-list">
            <div>
              <dt>
                <Wallet size={17} aria-hidden="true" /> Paid expenses
              </dt>
              <dd>
                <Totals totals={stats.paidTotals} empty="Nothing marked paid yet" />
              </dd>
            </div>
            <div>
              <dt>
                <CalendarClock size={17} aria-hidden="true" /> Planned expenses
              </dt>
              <dd>
                <Totals totals={stats.plannedTotals} empty="No planned costs yet" />
              </dd>
            </div>
            <div>
              <dt>
                <Award size={17} aria-hidden="true" /> Awarded scholarships
              </dt>
              <dd>
                <Totals totals={stats.awardedScholarships} empty="No awards recorded yet" />
              </dd>
            </div>
            <div>
              <dt>
                <FolderOpen size={17} aria-hidden="true" /> Document files
              </dt>
              <dd>
                <span className="money-empty">
                  {stats.documentsUploaded} uploaded · {stats.documentsPending} without a file
                </span>
              </dd>
            </div>
          </dl>
        </section>

        <section className="panel" aria-labelledby="recent-title">
          <div className="panelhead">
            <div>
              <h2 id="recent-title">Applications</h2>
              <p>Manage each university in one place</p>
            </div>
            <button className="textbtn" type="button" onClick={() => onNavigate("applications")}>
              Manage all <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          {workspace.applications.length > 0 ? (
            <ul className="recent-list">
              {workspace.applications.slice(0, 5).map((app) => (
                <li key={app.id}>
                  <button type="button" className="recent-item" onClick={() => onOpenApplication(app.id)}>
                    <span className="unilogo" aria-hidden="true">
                      {app.title.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="recent-body">
                      <strong>{app.title}</strong>
                      <small>{app.program || "Program not set"}</small>
                    </span>
                    <span className={`badge ${badgeClass(app.status)}`}>{app.status || "Not set"}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="panel-empty">
              <p>
                <FileText size={18} aria-hidden="true" /> Start tracking universities to keep requirements, timelines and
                fees together.
              </p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function badgeClass(status: string | undefined): string {
  switch (status) {
    case "Admitted":
    case "Enrolled":
      return "green";
    case "Rejected":
    case "Withdrawn":
      return "red";
    case "Under review":
    case "Waitlisted":
    case "Preparing":
      return "amber";
    case "Submitted":
      return "blue";
    default:
      return "neutral";
  }
}
