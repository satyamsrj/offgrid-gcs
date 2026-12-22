import { memo } from 'react';
import { Compass } from 'lucide-react';
import type { Attitude, Vec3 } from '@/types';

interface AttitudeHUDProps {
  attitude: Attitude;
  position: Vec3;
  velocity: Vec3;
  accent?: string;
  compact?: boolean;
  /** Badge while attitude data arrives. */
  liveLabel?: string;
}

const RAD2DEG = 180 / Math.PI;

export const AttitudeHUD = memo(function AttitudeHUD({
  attitude,
  position,
  velocity,
  accent = '#66FCF1',
  liveLabel = 'VIO LOCK',
  compact = false,
}: AttitudeHUDProps) {
  const hasAttitude = attitude.roll !== null && attitude.pitch !== null && attitude.yaw !== null;
  const rollDeg = hasAttitude ? attitude.roll! * RAD2DEG : 0;
  const pitchDeg = hasAttitude ? attitude.pitch! * RAD2DEG : 0;
  const yawDegRaw = hasAttitude ? attitude.yaw! * RAD2DEG : 0;
  const headingDeg = ((yawDegRaw % 360) + 360) % 360;

  const speed =
    velocity.x !== null && velocity.y !== null
      ? Math.hypot(velocity.x, velocity.y)
      : null;
  const alt = position.z;
  const pitchOffset = Math.max(-24, Math.min(24, pitchDeg * 0.9));

  const cardinals = [
    { deg: 0, label: 'N' },
    { deg: 90, label: 'E' },
    { deg: 180, label: 'S' },
    { deg: 270, label: 'W' },
  ];

  return (
    <div style={{ borderBottom: '1px solid var(--border-subtle)' }}>
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-1.5 border-b"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
      >
        <span className="flex items-center gap-1.5 text-[10px] font-mono tracking-[0.14em] uppercase text-muted font-semibold">
          <Compass size={11} color={accent} />
          ATTITUDE &amp; HDG
        </span>
        <span
          className="text-[9px] font-mono px-1.5 py-0.5 rounded-full tracking-wider uppercase font-semibold"
          style={
            hasAttitude
              ? { background: 'rgba(5, 150, 105, 0.12)', color: '#34D399' }
              : { background: '#263240', color: '#7C848D' }
          }
        >
          {hasAttitude ? liveLabel : 'STANDBY'}
        </span>
      </div>

      {/* Compact Heading Tape */}
      {!compact && (
        <div
          className="relative h-5 overflow-hidden border-b flex items-center justify-center"
          style={{ borderColor: 'var(--border-subtle)', background: '#141A22' }}
        >
          <div className="flex items-center gap-4 text-[9px] font-mono select-none">
            {cardinals.map((c) => {
              const diff = ((c.deg - headingDeg + 540) % 360) - 180;
              const active = hasAttitude && Math.abs(diff) < 35;
              return (
                <span key={c.label} style={{ color: active ? accent : '#7C848D', fontWeight: active ? 700 : 500 }}>
                  {c.label} {String(c.deg).padStart(3, '0')}°
                </span>
              );
            })}
          </div>
          <div
            className="absolute right-2 px-1.5 rounded text-[9px] font-mono font-bold tabular-nums"
            style={{ background: '#1F2833', color: hasAttitude ? '#C5C6C7' : '#7C848D', border: '1px solid #3E5161' }}
          >
            {hasAttitude ? `${headingDeg.toFixed(0).padStart(3, '0')}°` : '---°'}
          </div>
        </div>
      )}

      {/* Horizon Circle + Readouts */}
      <div className="px-3 py-2.5 flex items-center gap-3 bg-[#1F2833]">
        <div
          className="relative flex-shrink-0 rounded-full overflow-hidden"
          style={{
            width: 82,
            height: 82,
            border: `1px solid ${hasAttitude ? 'rgba(102, 252, 241, 0.55)' : '#3E5161'}`,
            background: '#141A22',
          }}
        >
          <svg viewBox="0 0 100 100" className="w-full h-full">
            <defs>
              <clipPath id="hudClipDaylight">
                <circle cx="50" cy="50" r="46" />
              </clipPath>
            </defs>

            <g clipPath="url(#hudClipDaylight)">
              {/* Crisp Daylight Sky (#E0F2FE) & Earth (#F1F5F9) */}
              <g
                transform={`translate(50, 50) rotate(${-rollDeg}) translate(0, ${pitchOffset})`}
                style={{ transition: 'transform 80ms linear' }}
              >
                <rect x="-80" y="-80" width="160" height="80" fill="#E0F2FE" />
                <rect x="-80" y="0" width="160" height="80" fill="#F1ECE4" />
                <line x1="-70" y1="0" x2="70" y2="0" stroke="#7C848D" strokeWidth="1.2" />
                {[-18, -9, 9, 18].map((y) => (
                  <line
                    key={y}
                    x1="-14"
                    y1={y}
                    x2="14"
                    y2={y}
                    stroke="#7C848D"
                    strokeOpacity="0.65"
                    strokeWidth="0.9"
                    strokeDasharray="4 4"
                  />
                ))}
              </g>
            </g>

            {/* Alpine Teal Boresight Reticle (#66FCF1) */}
            <path
              d="M 27 50 L 42 50 L 46 54 M 54 54 L 58 50 L 73 50"
              fill="none"
              stroke="#66FCF1"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <circle cx="50" cy="50" r="2.2" fill="#66FCF1" />
            <circle cx="50" cy="50" r="46" fill="none" stroke="#3E5161" strokeWidth="1.4" />
          </svg>
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-1.5 font-mono">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted uppercase tracking-wider">ALT</span>
            <span className="font-semibold tabular-nums text-text">
              {alt !== null ? `${alt.toFixed(2)} m` : '--'}
            </span>
          </div>

          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted uppercase tracking-wider">SPD</span>
            <span className="font-semibold tabular-nums text-text">
              {speed !== null ? `${speed.toFixed(2)} m/s` : '--'}
            </span>
          </div>

          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted uppercase tracking-wider">ROLL</span>
            <span className="font-semibold tabular-nums text-[#9EA4AA]">
              {hasAttitude ? `${rollDeg.toFixed(1)}°` : '--'}
            </span>
          </div>

          <div className="flex items-center justify-between text-[10px]">
            <span className="text-muted uppercase tracking-wider">PITCH</span>
            <span className="font-semibold tabular-nums text-[#9EA4AA]">
              {hasAttitude ? `${pitchDeg.toFixed(1)}°` : '--'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});
