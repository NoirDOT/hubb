'use client';

import { useAppStore } from '@/lib/store';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Bell,
  BellRing,
  Plus,
  Send,
  AlertTriangle,
  Info,
  XCircle,
  Trash2,
  Loader2,
  Play,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useState } from 'react';

const ALERT_TYPES = [
  { id: 'drawdown', label: 'Drawdown Exceeded' },
  { id: 'daily_loss', label: 'Daily Loss Limit' },
  { id: 'sharpe', label: 'Sharpe Ratio Drop' },
  { id: 'trades', label: 'Trade Count Anomaly' },
  { id: 'winrate', label: 'Win Rate Low' },
  { id: 'volatility', label: 'High Volatility' },
];

const CHANNELS = [
  { id: 'webhook', label: 'Webhook' },
  { id: 'email', label: 'Email' },
  { id: 'slack', label: 'Slack' },
  { id: 'telegram', label: 'Telegram' },
];

const SEVERITY_CONFIG = {
  info: { icon: Info, color: 'stem-text', tag: 'pepy-tag-blue' },
  warning: { icon: AlertTriangle, color: 'text-[#f97316]', tag: 'pepy-tag-orange' },
  critical: { icon: XCircle, color: 'loss-text', tag: 'pepy-tag-red' },
};

export function AlertPanel() {
  const { alertConfigs, alertEvents, backtestResult } = useAppStore();

  const [newAlertType, setNewAlertType] = useState('');
  const [newThreshold, setNewThreshold] = useState('');
  const [newChannel, setNewChannel] = useState('webhook');
  const [newWebhookUrl, setNewWebhookUrl] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAddAlert = () => {
    if (!newAlertType || !newThreshold) return;
    const config = {
      id: `alert-${Date.now()}`,
      type: newAlertType,
      severity: 'info' as const,
      threshold: Number(newThreshold),
      channel: (newChannel === 'slack' || newChannel === 'telegram') ? 'webhook' : newChannel as 'toast' | 'webhook' | 'email',
      webhookUrl: newWebhookUrl,
      isActive: true,
      enabled: true,
    };
    useAppStore.getState().addAlertConfig(config);
    setNewAlertType('');
    setNewThreshold('');
    setNewWebhookUrl('');
  };

  const handleToggleAlert = (id: string, enabled: boolean) => {
    useAppStore.getState().updateAlertConfig(id, { enabled, isActive: enabled });
  };

  const handleRemoveAlert = (id: string) => {
    const { alertConfigs, setAlertConfigs } = useAppStore.getState();
    setAlertConfigs(alertConfigs.filter((c) => c.id !== id));
  };

  const handleTestAlert = () => {
    const event = {
      id: `event-${Date.now()}`,
      alertType: 'test',
      message: 'Test alert triggered successfully',
      severity: 'info' as const,
      triggeredAt: new Date().toISOString(),
    };
    useAppStore.getState().addAlertEvent(event);
  };

  const handleRunAlertCheck = async () => {
    if (!backtestResult) return;
    const { alertConfigs, addAlertEvent, setAlertEvents } = useAppStore.getState();
    if (alertConfigs.length === 0) {
      setError('No alert configs to check. Add some alerts first.');
      return;
    }

    setIsChecking(true);
    setError(null);

    try {
      const metrics = backtestResult.metrics;
      const drawdownPct = metrics.maxDrawdown;

      const res = await fetch('/api/backtest/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configs: alertConfigs.filter((c) => c.isActive || c.enabled),
          metrics,
          drawdownPct,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Alert check failed');

      // API returns AlertEvent[] directly
      const events: any[] = Array.isArray(data) ? data : [];
      if (events.length > 0) {
        // Add each event to the store
        for (const evt of events) {
          addAlertEvent(evt);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Alert check failed');
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className="space-y-0">
      {error && <div className="p-3 border border-loss/20 bg-loss/5 text-sm loss-text">{error}</div>}

      {/* Add New Alert */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <Plus className="w-4 h-4" />
            Add Alert
          </h3>
        </header>
        <div className="space-y-3">
          {/* Type */}
          <div className="space-y-1.5">
            <Label className="pepy-label">Alert Type</Label>
            <Select value={newAlertType} onValueChange={setNewAlertType}>
              <SelectTrigger className="w-full h-8 text-xs">
                <SelectValue placeholder="Select type..." />
              </SelectTrigger>
              <SelectContent>
                {ALERT_TYPES.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Threshold */}
          <div className="space-y-1.5">
            <Label className="pepy-label">Threshold</Label>
            <Input
              type="number"
              step="0.01"
              placeholder="e.g. 0.05 for 5%"
              value={newThreshold}
              onChange={(e) => setNewThreshold(e.target.value)}
              className="h-8 text-xs font-serif"
            />
          </div>

          {/* Channel */}
          <div className="space-y-1.5">
            <Label className="pepy-label">Channel</Label>
            <Select value={newChannel} onValueChange={setNewChannel}>
              <SelectTrigger className="w-full h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNELS.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Webhook URL */}
          {newChannel === 'webhook' && (
            <div className="space-y-1.5">
              <Label className="pepy-label">Webhook URL</Label>
              <Input
                type="url"
                placeholder="https://hooks.example.com/..."
                value={newWebhookUrl}
                onChange={(e) => setNewWebhookUrl(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          )}

          <Button
            onClick={handleAddAlert}
            disabled={!newAlertType || !newThreshold}
            className="w-full pepy-btn-primary"
            size="sm"
          >
            <Plus className="w-4 h-4 mr-2" />
            Add Alert
          </Button>
        </div>
      </section>

      {/* Run Alert Check */}
      <section className="pt-6 pb-4 border-b border-rule space-y-3">
        <Button
          onClick={handleRunAlertCheck}
          disabled={isChecking || !backtestResult || alertConfigs.length === 0}
          className="w-full pepy-btn-primary"
          size="sm"
        >
          {isChecking ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Checking Alerts...
            </>
          ) : (
            <>
              <Play className="w-4 h-4 mr-2" />
              Evaluate Alerts
            </>
          )}
        </Button>
        {!backtestResult && (
          <div className="p-4 border border-amber-500/30 bg-amber-500/5 text-center space-y-2">
            <p className="text-sm font-medium">Run a backtest first to evaluate alerts</p>
            <button
              onClick={() => useAppStore.getState().setActiveTab('backtest')}
              className="text-xs font-serif px-3 py-1.5 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 rounded transition-colors"
            >
              Go to Backtest Tab →
            </button>
          </div>
        )}
      </section>

      {/* Alert Config List */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <Bell className="w-4 h-4" />
            Active Alerts
          </h3>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-[10px] pepy-btn-outline"
            onClick={handleTestAlert}
          >
            <Send className="w-3 h-3 mr-1" />
            Test
          </Button>
        </header>
        <div>
          {alertConfigs.length === 0 ? (
            <p className="pepy-body-serif muted-text text-center py-4">
              No alerts configured. Add one above.
            </p>
          ) : (
            <div className="space-y-2">
              {alertConfigs.map((config) => (
                <div
                  key={config.id}
                  className={cn(
                    'flex items-center justify-between p-3 border',
                    config.enabled ? 'border-rule' : 'border-rule/60 opacity-60',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <Switch
                      checked={config.enabled}
                      onCheckedChange={(checked) => handleToggleAlert(config.id, checked)}
                    />
                    <div>
                      <p className="pepy-value">
                        {ALERT_TYPES.find((t) => t.id === config.type)?.label || config.type}
                      </p>
                      <p className="pepy-label">
                        Threshold: {config.threshold} • Channel: {config.channel}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0 muted-text hover:text-loss pepy-btn-ghost"
                    onClick={() => handleRemoveAlert(config.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Recent Alert Events */}
      <section className="pt-6 pb-4 border-b border-rule">
        <header className="pb-4 flex items-baseline justify-between gap-4 flex-wrap">
          <h3 className="pepy-heading-md flex items-center gap-2">
            <BellRing className="w-4 h-4" />
            Recent Events
          </h3>
        </header>
        <ScrollArea className="max-h-64">
          {alertEvents.length === 0 ? (
            <p className="pepy-body-serif muted-text text-center py-4">
              No alert events yet
            </p>
          ) : (
            <div className="space-y-2">
              {alertEvents.slice(0, 20).map((event) => {
                const severity = SEVERITY_CONFIG[event.severity as keyof typeof SEVERITY_CONFIG] || SEVERITY_CONFIG.info;
                const Icon = severity.icon;

                return (
                  <div
                    key={event.id}
                    className="flex items-start gap-2 p-2 border border-rule"
                  >
                    <Icon className={cn('w-4 h-4 shrink-0 mt-0.5', severity.color)} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className={severity.tag}>
                          {event.severity.toUpperCase()}
                        </span>
                        <span className="pepy-label shrink-0">
                          {new Date(event.triggeredAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="pepy-value mt-1">{event.message}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </section>
    </div>
  );
}
