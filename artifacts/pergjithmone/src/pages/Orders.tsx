import React, { useState } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import { useListOrders } from '@workspace/api-client-react-tsconfig';
import { Link } from 'wouter';
import { format } from 'date-fns';
import { sq as sqLocale } from 'date-fns/locale';
import { Button } from '@/components/ui/button';
import { Package, ExternalLink, Loader2 } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { authFetch } from '@/lib/authFetch';
import { openWhatsAppUrl } from '@/lib/openWhatsApp';

export default function Orders() {
  const { lang } = useLanguage();
  const { data: orders, isLoading } = useListOrders();
  const [waBusyId, setWaBusyId] = useState<number | null>(null);

  const openWhatsApp = async (orderId: number) => {
    if (waBusyId != null) return;
    setWaBusyId(orderId);
    try {
      const r = await authFetch(`/api/orders/${orderId}/whatsapp?lang=${lang}`);
      if (!r.ok) throw new Error('WhatsApp link failed');
      const body = await r.json() as { url?: string };
      if (!body.url) throw new Error('Missing WhatsApp URL');
      void fetch('/api/analytics/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'wp_click', path: `/orders/${orderId}` }),
      }).catch(() => {});
      openWhatsAppUrl(body.url);
    } catch {
      alert(lang === 'sq'
        ? 'Nuk u hap WhatsApp. Provo përsëri.'
        : 'Could not open WhatsApp. Please try again.');
    } finally {
      setWaBusyId(null);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending':   return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      case 'confirmed': return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'printing':  return 'bg-purple-100 text-purple-800 border-purple-200';
      case 'shipped':   return 'bg-indigo-100 text-indigo-800 border-indigo-200';
      case 'delivered': return 'bg-green-100 text-green-800 border-green-200';
      case 'cancelled': return 'bg-red-100 text-red-800 border-red-200';
      default:          return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  const getStatusLabel = (status: string) => {
    const map: Record<string, { sq: string; en: string }> = {
      pending:   { sq: 'Në pritje',   en: 'Pending' },
      confirmed: { sq: 'Konfirmuar',  en: 'Confirmed' },
      printing:  { sq: 'Në printim',  en: 'Printing' },
      shipped:   { sq: 'Nisur',       en: 'Shipped' },
      delivered: { sq: 'Dorëzuar',    en: 'Delivered' },
      cancelled: { sq: 'Anulluar',    en: 'Cancelled' },
    };
    return map[status]?.[lang] ?? status;
  };

  return (
    <AppLayout>
      <div className="container mx-auto px-4 py-12 max-w-4xl">
        <h1 className="text-3xl md:text-4xl font-serif font-medium mb-10">
          {lang === 'sq' ? 'Porositë e mia' : 'My orders'}
        </h1>

        {isLoading ? (
          <div className="space-y-4">
            {[1, 2].map(i => (
              <div key={i} className="h-32 bg-muted animate-pulse rounded-2xl" />
            ))}
          </div>
        ) : orders?.length === 0 ? (
          <div className="text-center py-24 bg-secondary rounded-3xl border border-border">
            <Package size={64} className="mx-auto text-muted-foreground mb-6 opacity-50" />
            <h2 className="text-2xl font-serif mb-2">
              {lang === 'sq' ? 'Nuk keni asnjë porosi' : 'No orders yet'}
            </h2>
            <p className="text-muted-foreground mb-8">
              {lang === 'sq'
                ? 'Krijoni një projekt të ri dhe porositni albumin tuaj.'
                : 'Create a new project and order your album.'}
            </p>
            <Link href="/krijo">
              <Button size="lg" className="rounded-full">
                {lang === 'sq' ? 'Krijo Projekt' : 'Create Project'}
              </Button>
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            {orders?.map(order => (
              <div
                key={order.id}
                className="bg-card border border-border rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-sm"
              >
                <div className="flex items-center gap-6">
                  <div className="w-16 h-16 bg-secondary rounded-xl flex items-center justify-center text-muted-foreground border border-border">
                    <Package size={24} />
                  </div>
                  <div>
                    <div className="flex items-center gap-3 mb-1">
                      <h3 className="font-semibold text-lg">
                        {lang === 'sq' ? 'Porosia' : 'Order'} #{order.id}
                      </h3>
                      <span className={`text-[10px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full border ${getStatusColor(order.status)}`}>
                        {getStatusLabel(order.status)}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground mb-1">
                      {lang === 'sq' ? 'Data:' : 'Date:'}{' '}
                      {format(new Date(order.createdAt), 'dd MMM, yyyy HH:mm', { locale: lang === 'sq' ? sqLocale : undefined })}
                    </p>
                    <p className="font-medium text-foreground">
                      {Number(order.priceLek || 0).toLocaleString()} LEK
                      <span className="text-muted-foreground font-normal text-sm ml-1.5">
                        {lang === 'sq' ? '(me dorëzim)' : '(on delivery)'}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 md:border-l md:border-border md:pl-6">
                  {(order.status === 'pending' || order.status === 'confirmed') && (
                    <Button
                      type="button"
                      size="sm"
                      className="w-full md:w-auto text-white"
                      style={{ background: '#25D366' }}
                      disabled={waBusyId === order.id}
                      onClick={() => void openWhatsApp(order.id)}
                    >
                      {waBusyId === order.id
                        ? <Loader2 size={14} className="animate-spin mr-2" />
                        : <span className="mr-1.5">📱</span>}
                      {lang === 'sq' ? 'Dërgo në WhatsApp' : 'Send on WhatsApp'}
                    </Button>
                  )}
                  <Link href={`/editor/${order.projectId}`}>
                    <Button variant="outline" size="sm" className="w-full md:w-auto">
                      {lang === 'sq' ? 'Shiko Projektin' : 'View Project'}
                      <ExternalLink size={14} className="ml-2" />
                    </Button>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
