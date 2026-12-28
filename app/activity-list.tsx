type ActivityRow = { label: string; status: string; occurredAt: number };

export function ActivityList({ activity }: { activity: ActivityRow[] }) {
  return (
    <div className="loan-activity" aria-label="Recent automation activity">
      <h4>Recent automation</h4>
      {activity.length === 0 ? (
        <p>No automation activity recorded.</p>
      ) : (
        <ul>
          {activity.map((item) => (
            <li key={`${item.label}-${item.status}-${item.occurredAt}`}>
              <span className={`activity-status activity-${item.status}`}>{item.status}</span>
              <span>{capitalize(item.label)}</span>
              <time dateTime={new Date(item.occurredAt).toISOString()}>{formatRelativeTime(item.occurredAt)}</time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatRelativeTime(timestamp: number) {
  const difference = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(difference / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
