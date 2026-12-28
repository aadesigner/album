import React, { useMemo, useState } from 'react';
import { AdminLayout, ADMIN } from '@/components/layout/AdminLayout';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { RefreshCw, Target, Users, ShoppingBag, Wallet } from 'lucide-react';
import { Link } from 'wouter';
import { authFetch } from '@/lib/authFetch';

const RANGES = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'last_3_months', label: '3 months' },
  { id: 'year', label: 'This year' },
] as const;

type RangeId = (typeof RANGES)[number]['id'];

type AcquisitionPayload = {
  label: string;
  totals: { signups: number; attributed: number; unknown: number; ordered: number; revenue: number };
  channels: Array<{ source: string; signups: number; ordered: number; revenue: number; conversion: number }>;
  campaigns: Array<{ campaign: string; source: string; signups: number; ordered: number }>;
  recent: Array<{ id: number; name: string | null; phone: string | null; source: string; campaign: string | null; detail: string | null; createdAt: string }>;
};

function fmtLek(n: number) {
  return `${Math.round(Number(n || 0)).toLocaleString()} L`;
}

export default function AdminAcquisition() {
  const [range, setRange] = useState<RangeId>('month');
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['admin-acquisition', range],
    queryFn: async () => {
      const res = await authFetch(`/api/admin/acquisition?range=${range}`);
      if (!res.ok) throw new Error('Failed to load acquisition');
      return res.json() as Promise<AcquisitionPayload>;
    },
  });

  const maxSignups = useMemo(
    () => Math.max(1, ...(data?.channels.map((c) => c.signups) || [1])),
    [data],
  );

  return (
    <AdminLayout>
      <div className="p-3 sm:p-4 md:p-5 max-w-screen-xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-6">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.18em] uppercase mb-1.5" style={{ color: ADMIN.blush }}>
              Growth
            </p>
            <h1 className="text-3xl font-serif font-semibold mb-1" style={{ color: ADMIN.ink }}>Acquisition</h1>
            <p className="text-sm" style={{ color: ADMIN.muted }}>
              Where new accounts came from — Instagram, ads, Google, and the rest. First visit is kept until signup; the last campaign wins if they came back through an ad.
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="p-2.5 rounded-2xl border self-start"
            style={{ borderColor: ADMIN.line, color: ADMIN.muted }}
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-5">
          {RANGES.map((r) => {
            const active = range === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                className="px-3 py-1.5 rounded-full text-[11px] font-semibold border"
                style={{
                  borderColor: active ? ADMIN.blush : ADMIN.line,
                  background: active ? ADMIN.blushSoft : ADMIN.card,
                  color: active ? ADMIN.blushDeep : ADMIN.muted,
                }}
              >
                {r.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          {[
            { label: 'Signups', value: data?.totals.signups ?? 0, Icon: Users },
            { label: 'Attributed', value: data?.totals.attributed ?? 0, Icon: Target },
            { label: 'Ordered', value: data?.totals.ordered ?? 0, Icon: ShoppingBag },
            { label: 'Cohort revenue', value: fmtLek(data?.totals.revenue ?? 0), Icon: Wallet },
          ].map((card) => (
            <div key={card.label} className="rounded-2xl p-4" style={{ background: ADMIN.card, border: `1px solid ${ADMIN.line}` }}>
              <div className="flex items-center gap-2 mb-2">
                <card.Icon size={14} style={{ color: ADMIN.blushDeep }} />
                <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: ADMIN.muted }}>{card.label}</p>
              </div>
              <p className="text-2xl font-semibold" style={{ color: ADMIN.ink }}>{isLoading ? '—' : card.value}</p>
            </div>
          ))}
        </div>

        <div className="grid lg:grid-cols-2 gap-4 mb-4">
          <div className="rounded-2xl overflow-hidden" style={{ background: ADMIN.card, border: `1px solid ${ADMIN.line}` }}>
            <div className="px-5 py-4 border-b" style={{ borderColor: ADMIN.line }}>
              <h2 className="font-serif text-lg font-semibold" style={{ color: ADMIN.ink }}>Channels</h2>
              <p className="text-xs" style={{ color: ADMIN.muted }}>{data?.label || 'This month'} · signup cohort</p>
            </div>
            <div className="p-4 space-y-3">
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-10 rounded-xl animate-pulse" style={{ background: ADMIN.blushSoft }} />)
              ) : !data?.channels.length ? (
                <p className="text-sm py-8 text-center" style={{ color: ADMIN.muted }}>No signups in this range</p>
              ) : data.channels.map((row) => (
                <Link key={row.source} href={`/heyadmin/perdorues?source=${encodeURIComponent(row.source)}`} className="block">
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <p className="text-sm font-semibold" style={{ color: ADMIN.ink }}>{row.source}</p>
                    <p className="text-xs" style={{ color: ADMIN.muted }}>
                      {row.signups} signup{row.signups === 1 ? '' : 's'} · {row.ordered} ordered · {row.conversion}% · {fmtLek(row.revenue)}
                    </p>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: ADMIN.blushSoft }}>
                    <div className="h-full rounded-full" style={{ width: `${(row.signups / maxSignups) * 100}%`, background: ADMIN.blush }} />
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div className="rounded-2xl overflow-hidden" style={{ background: ADMIN.card, border: `1px solid ${ADMIN.line}` }}>
            <div className="px-5 py-4 border-b" style={{ borderColor: ADMIN.line }}>
              <h2 className="font-serif text-lg font-semibold" style={{ color: ADMIN.ink }}>Campaigns</h2>
              <p className="text-xs" style={{ color: ADMIN.muted }}>From utm_campaign on the winning visit</p>
            </div>
            <div className="p-4 space-y-2">
              {!data?.campaigns.length ? (
                <p className="text-sm py-8 text-center" style={{ color: ADMIN.muted }}>No named campaigns yet</p>
              ) : data.campaigns.map((row) => (
                <div key={`${row.source}-${row.campaign}`} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5" style={{ background: ADMIN.blushSoft }}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: ADMIN.ink }}>{row.campaign}</p>
                    <p className="text-[11px] truncate" style={{ color: ADMIN.muted }}>{row.source}</p>
                  </div>
                  <p className="text-xs shrink-0" style={{ color: ADMIN.muted }}>
                    {row.signups} signup{row.signups === 1 ? '' : 's'} · {row.ordered} ordered
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-2xl overflow-hidden" style={{ background: ADMIN.card, border: `1px solid ${ADMIN.line}` }}>
          <div className="px-5 py-4 border-b" style={{ borderColor: ADMIN.line }}>
            <h2 className="font-serif text-lg font-semibold" style={{ color: ADMIN.ink }}>Recent signups</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ borderBottom: `1px solid ${ADMIN.line}` }}>
                  {['User', 'Came from', 'Campaign', 'Joined'].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wider" style={{ color: ADMIN.muted }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!data?.recent.length ? (
                  <tr><td colSpan={4} className="px-4 py-10 text-center text-sm" style={{ color: ADMIN.muted }}>No signups in this range</td></tr>
                ) : data.recent.map((u) => (
                  <tr key={u.id} style={{ borderTop: `1px solid ${ADMIN.line}` }}>
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold" style={{ color: ADMIN.ink }}>{u.name || '—'}</p>
                      <p className="text-[10px]" style={{ color: ADMIN.muted }}>{u.phone || `User #${u.id}`}</p>
                    </td>
                    <td className="px-4 py-3 text-xs" title={u.detail || undefined}>{u.source}</td>
                    <td className="px-4 py-3 text-xs" style={{ color: ADMIN.muted }}>{u.campaign || '—'}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: ADMIN.muted }}>
                      {u.createdAt ? format(new Date(u.createdAt), 'MMM d, HH:mm') : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
