import { formatCountdown } from "../utils/format";

export function CountdownRing({
  remainingMs,
  totalSeconds,
  label,
  sublabel,
  accent = "gold",
  size = 96,
}) {
  const totalMs = Math.max((totalSeconds || 1) * 1000, 1);
  const clamped = Math.max(0, Math.min(remainingMs ?? 0, totalMs));
  const progress = clamped / totalMs;

  const strokeWidth = 5;
  const radius = (size - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  const urgent = remainingMs != null && remainingMs > 0 && remainingMs <= 15000;
  const ringTone = urgent ? "danger" : accent;

  return (
    <div className={`countdown-ring-card tone-${ringTone}`}>
      <div className="ring-wrap" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            className="ring-track"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={strokeWidth}
            fill="none"
          />
          <circle
            className="ring-progress"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={strokeWidth}
            fill="none"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </svg>
        <div className="ring-center">
          <span className="ring-time">{formatCountdown(remainingMs)}</span>
        </div>
      </div>
      <div className="ring-meta">
        <span className="ring-label">{label}</span>
        {sublabel && <small className="ring-sublabel">{sublabel}</small>}
      </div>
    </div>
  );
}

