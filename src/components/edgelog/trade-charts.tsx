"use client";

// Chart pictures that the Telegram bot saved for a trade, plus the outside
// chart link (TradingView or a broker snapshot) when the trade has one.
//
// Two shapes:
//   <TradeChartThumbs> — small pictures for a table row or a list card.
//   <TradeChartGallery> — full width pictures for the trade drawer.
//
// The picture bytes come from /api/edgelog/trade-image/<id>, which serves the
// row from the database.

export interface TradeImageMeta {
  id: string;
  caption?: string | null;
}

function src(id: string) {
  return `/api/edgelog/trade-image/${id}`;
}

export function TradeChartThumbs({
  images,
  size = 34,
}: {
  images?: TradeImageMeta[];
  size?: number;
}) {
  const list = images ?? [];
  if (list.length === 0) return null;
  return (
    <div className="flex items-center gap-1">
      {list.slice(0, 3).map((img) => (
        <a
          key={img.id}
          href={src(img.id)}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={img.caption ?? "Chart screenshot"}
          className="block shrink-0"
        >
          <img
            src={src(img.id)}
            alt={img.caption ?? "Chart screenshot"}
            width={size}
            height={size}
            loading="lazy"
            className="object-cover border border-[var(--rule)] bg-[var(--bg-3)]"
            style={{ width: size, height: size }}
          />
        </a>
      ))}
      {list.length > 3 && (
        <span className="text-[10px] font-serif text-[var(--text-3)]">
          +{list.length - 3}
        </span>
      )}
    </div>
  );
}

export function TradeChartGallery({
  images,
  ticket,
  chartUrl,
}: {
  images?: TradeImageMeta[];
  ticket: number;
  chartUrl?: string | null;
}) {
  const list = images ?? [];
  const hasAnything = list.length > 0 || Boolean(chartUrl);
  if (!hasAnything) {
    return (
      <p className="text-[11px] font-serif text-[var(--text-3)]">
        No chart yet. Send a picture to the Telegram bot, or paste a link.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {chartUrl && (
        <a
          href={chartUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--green)] hover:text-[var(--green)] text-[11px] font-serif"
        >
          Open chart link
        </a>
      )}
      {list.map((img) => (
        <a
          key={img.id}
          href={src(img.id)}
          target="_blank"
          rel="noreferrer"
          className="block"
          onClick={(e) => e.stopPropagation()}
        >
          <img
            src={src(img.id)}
            alt={img.caption ?? `Chart for trade ${ticket}`}
            loading="lazy"
            className="w-full border border-[var(--rule)] bg-[var(--bg-3)]"
          />
        </a>
      ))}
      {list.some((i) => i.caption) && (
        <ul className="space-y-0.5">
          {list
            .filter((i) => i.caption)
            .map((i) => (
              <li
                key={`cap-${i.id}`}
                className="text-[10px] font-serif text-[var(--text-3)] italic"
              >
                “{i.caption}”
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
