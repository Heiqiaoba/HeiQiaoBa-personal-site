import { useId } from 'react';

type AgentCoreIconProps = {
  /** 简化模式：用于小尺寸头像/欢迎区，省去发光滤镜与轨道细节 */
  compact?: boolean;
  className?: string;
};

/**
 * 管理员助手品牌标记：霓虹核心 + 双向旋转轨道 + 呼吸光晕。
 * 纯 SVG + CSS 动画，不依赖图片资源，深色/浅色背景下都能保持对比度。
 */
export function AgentCoreIcon({ compact = false, className }: AgentCoreIconProps) {
  const rawId = useId().replace(/:/g, '');
  const core = `agent-core-${rawId}`;
  const orbit = `agent-orbit-${rawId}`;
  const glow = `agent-glow-${rawId}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={`agent-core-icon${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`}
    >
      <defs>
        <radialGradient id={core} cx="38%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#e6fbff" />
          <stop offset="32%" stopColor="#56d8ff" />
          <stop offset="68%" stopColor="#5b6cff" />
          <stop offset="100%" stopColor="#9b3dff" />
        </radialGradient>
        <linearGradient id={orbit} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38f8ff" />
          <stop offset="50%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#f472b6" />
        </linearGradient>
        {!compact && (
          <filter id={glow} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        )}
      </defs>

      {!compact && (
        <circle
          className="agent-core-halo"
          cx="32"
          cy="32"
          r="26"
          fill={`url(#${orbit})`}
          opacity="0.18"
        />
      )}

      <g className="agent-core-orbit" style={{ transformOrigin: '32px 32px' }}>
        <ellipse
          cx="32"
          cy="32"
          rx="28"
          ry="12"
          transform="rotate(-28 32 32)"
          stroke={`url(#${orbit})`}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="34 10 6 10"
          filter={compact ? undefined : `url(#${glow})`}
        />
        <circle
          cx="57"
          cy="19"
          r="2.6"
          fill="#67f5ff"
          filter={compact ? undefined : `url(#${glow})`}
        />
      </g>

      {!compact && (
        <g className="agent-core-orbit-reverse" style={{ transformOrigin: '32px 32px' }}>
          <ellipse
            cx="32"
            cy="32"
            rx="25"
            ry="10"
            transform="rotate(34 32 32)"
            stroke={`url(#${orbit})`}
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeDasharray="18 14 4 14"
            opacity="0.8"
          />
          <circle cx="9" cy="44" r="1.8" fill="#f9a8d4" />
        </g>
      )}

      <g className="agent-core-pulse" style={{ transformOrigin: '32px 32px' }}>
        <path
          d="M32 13.5 46.5 21.8v15.4L32 45.5 17.5 37.2V21.8L32 13.5Z"
          fill={`url(#${core})`}
          stroke="#d8f8ff"
          strokeOpacity="0.55"
          strokeWidth="1.2"
          filter={compact ? undefined : `url(#${glow})`}
        />
        <path
          d="M32 21.5 34.3 29.7 42.5 32 34.3 34.3 32 42.5 29.7 34.3 21.5 32 29.7 29.7 32 21.5Z"
          fill="#fff"
          fillOpacity="0.94"
        />
        <circle cx="32" cy="32" r="2.1" fill="#7c3aed" />
      </g>
    </svg>
  );
}
