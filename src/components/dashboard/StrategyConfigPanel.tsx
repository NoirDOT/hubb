'use client';

import { useAppStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import {
  Play,
  RotateCcw,
  Loader2,
  ChevronDown,
  ChevronUp,
  Save,
  Download,
  Upload,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  X,
  Clock,
} from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import type { StrategyVersion } from '@/lib/backtest/types';
import type { Timeframe } from '@/lib/backtest/types';
import { TIMEFRAME_PRESETS } from '@/lib/backtest/types';
import { cn } from '@/lib/utils';
import { SymbolCombobox } from '@/components/dashboard/SymbolCombobox';

function ImportNotificationToast() {
  const { importNotification, clearImportNotification } = useAppStore();

  useEffect(() => {
    if (importNotification) {
      const timer = setTimeout(() => {
        clearImportNotification();
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [importNotification, clearImportNotification]);

  if (!importNotification) return null;

  const bgColor = {
    success: 'bg-green-50 dark:bg-green-950 border-green-500 text-green-900 dark:text-green-100',
    error: 'bg-red-50 dark:bg-red-950 border-red-500 text-red-900 dark:text-red-100',
    info: 'bg-blue-50 dark:bg-blue-950 border-blue-500 text-blue-900 dark:text-blue-100',
  }[importNotification.type];

  const Icon = {
    success: CheckCircle2,
    error: XCircle,
    info: AlertTriangle,
  }[importNotification.type];

  return (
    <div className={cn('fixed top-4 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-md border shadow-lg animate-in slide-in-from-right fade-in duration-300', bgColor)}>
      <Icon className="h-5 w-5 flex-shrink-0" />
      <div className="flex flex-col">
        <span className="font-medium text-sm">{importNotification.type === 'success' ? 'Strategy Imported!' : importNotification.type === 'error' ? 'Import Failed' : 'Import Info'}</span>
        <span className="text-xs opacity-80">{importNotification.message}</span>
        {importNotification.strategyName && (<span className="text-xs font-serif mt-1 opacity-60">→ {importNotification.strategyName}</span>)}
      </div>
      <button onClick={clearImportNotification} className="ml-2 p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"><X className="h-4 w-4" /></button>
    </div>
  );
}

export function StrategyConfigPanel() {
  // Fix: Added dataSourceMode, alpacaApiKey, alpacaApiSecret, alpacaIsPaper
  const {
    strategies, 
    symbols, 
    selectedStrategyId, 
    strategyParams, 
    selectedSymbol, 
    startDate, 
    endDate,
    initialCapital, 
    commissionPerTrade,
    slippagePct,
    positionSizePct,
    riskPerTradePct,
    stopLossPct,
    takeProfitR,
    selectedTimeframe,
    isRunning, 
    strategyVersions, 
    selectedVersionId, 
    selectStrategy, 
    updateParam, 
    setConfig,
    setSelectedVersionId, 
    addStrategyVersion, 
    addCustomStrategy, 
    setImportNotification,
    setIsImporting, 
    isImporting,
    // These 4 were missing - now added:
    dataSourceMode,
    alpacaApiKey,
    alpacaApiSecret,
    alpacaIsPaper,
  } = useAppStore();

  const [showAdvanced, setShowAdvanced] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedStrategy = strategies.find((s) => s.id === selectedStrategyId);

  const handleRunBacktest = async () => {
      if (!selectedStrategyId) return;
      const { setIsRunning, setBacktestResult, setActiveTab, setError } =
        useAppStore.getState();
      setIsRunning(true);
      setError(null);
      setActiveTab('backtest');

      try {
        // ✅ FIX: Include dataSource and Alpaca credentials in backtest request
        const requestBody: Record<string, any> = {
          strategyId: selectedStrategyId,
          symbol: selectedSymbol,
          startDate,
          endDate,
          initialCapital,
          commissionPerTrade,
          slippagePct,
          positionSizePct,
          // 🆕 Risk-per-trade sizing — only sent when both > 0 (engine treats 0/undefined as disabled)
          riskPerTradePct: riskPerTradePct > 0 && stopLossPct > 0 ? riskPerTradePct : undefined,
          stopLossPct: riskPerTradePct > 0 && stopLossPct > 0 ? stopLossPct : undefined,
          takeProfitR: takeProfitR > 0 ? takeProfitR : undefined,
          strategyParams,
          timeframe: selectedTimeframe, // Also send timeframe!
          // ✅ Pass data source selection
          dataSource: dataSourceMode,
        };

        // If using Alpaca, include credentials (backend falls back to .env if omitted)
        if (dataSourceMode === 'alpaca') {
          if (alpacaApiKey && alpacaApiSecret) {
            requestBody.alpacaApiKey = alpacaApiKey;
            requestBody.alpacaApiSecret = alpacaApiSecret;
          }
          requestBody.alpacaIsPaper = alpacaIsPaper;
        }


        const res = await fetch('/api/backtest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        });

        const data = await res.json();
        if (data.error) throw new Error(data.error);
        setBacktestResult(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Backtest failed');
      } finally {
        setIsRunning(false);
      }
    };

  const handleReset = () => { if (selectedStrategy) selectStrategy(selectedStrategy.id); };

  const handleSaveVersion = () => {
    if (!selectedStrategyId) return;
    const { backtestResult } = useAppStore.getState();
    addStrategyVersion({ id: `v-${Date.now()}`, strategyId: selectedStrategyId, version: strategyVersions.length + 1, code: '', paramsJson: JSON.stringify(strategyParams), changelog: `Saved with ${Object.entries(strategyParams).map(([k, v]) => `${k}=${v}`).join(', ')}`, sharpe: backtestResult?.metrics?.sharpeRatio ?? 0, totalReturn: backtestResult?.metrics?.totalReturn ?? 0, maxDrawdown: backtestResult?.metrics?.maxDrawdown ?? 0, parentId: strategyVersions.length > 0 ? strategyVersions[strategyVersions.length - 1].id : null, createdAt: new Date().toISOString() });
  };

  const handleExportJSON = () => {
    const config = { strategyId: selectedStrategyId, strategyParams, selectedSymbol, startDate, endDate, initialCapital, commissionPerTrade, slippagePct, positionSizePct, riskPerTradePct, stopLossPct, timeframe: selectedTimeframe };
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `quantforge-config-${selectedStrategyId || 'default'}.json`; a.click(); URL.revokeObjectURL(url);
    setImportNotification({ type: 'info', message: 'Configuration exported successfully', timestamp: Date.now() });
  };

  const handleImportJSON = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    setIsImporting(true);
    try {
      const text = await file.text();
      const config = JSON.parse(text);
      const isStrategyDefinition = config.id && config.name && (config.entryRules || config.indicators || config.paramDefs);
      if (isStrategyDefinition) {
        const res = await fetch('/api/strategies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to import strategy');
        const newStrategy = { id: data.strategy.id, name: data.strategy.name, description: data.strategy.description, category: data.strategy.category, paramDefs: data.strategy.paramDefs || [], defaultParams: data.strategy.defaultParams || {}, preferredTimeframe: config.timeframe || undefined, generate: () => [] };
        addCustomStrategy(newStrategy as any);
        selectStrategy(data.strategy.id);
        if (config.timeframe) setConfig({ selectedTimeframe: config.timeframe as Timeframe });
        setImportNotification({ type: 'success', message: data.message || `Strategy "${config.name}" imported and ready!`, strategyName: config.name, timestamp: Date.now() });
      } else {
        let updatedFields: string[] = [];
        if (config.strategyId) { selectStrategy(config.strategyId); updatedFields.push(`strategy → ${config.strategyId}`); }
        if (config.selectedSymbol) { setConfig({ selectedSymbol: config.selectedSymbol }); updatedFields.push(`symbol → ${config.selectedSymbol}`); }
        if (config.startDate) { setConfig({ startDate: config.startDate }); updatedFields.push(`start → ${config.startDate}`); }
        if (config.endDate) { setConfig({ endDate: config.endDate }); updatedFields.push(`end → ${config.endDate}`); }
        if (config.initialCapital) { setConfig({ initialCapital: config.initialCapital }); updatedFields.push(`capital → $${config.initialCapital}`); }
        if (config.commissionPerTrade !== undefined) { setConfig({ commissionPerTrade: config.commissionPerTrade }); updatedFields.push(`commission → $${config.commissionPerTrade}`); }
        if (config.slippagePct !== undefined) { setConfig({ slippagePct: config.slippagePct }); updatedFields.push(`slippage → ${(config.slippagePct * 100).toFixed(2)}%`); }
        if (config.positionSizePct !== undefined) { setConfig({ positionSizePct: config.positionSizePct }); updatedFields.push(`size → ${config.positionSizePct}%`); }
        // 🆕 Import evolved strategy params from genetic breeder exports
        if (config.strategyParams && typeof config.strategyParams === 'object') {
          for (const [key, value] of Object.entries(config.strategyParams)) {
            if (typeof value === 'number') updateParam(key, value);
          }
          updatedFields.push(`params → ${Object.keys(config.strategyParams).length} evolved`);
        }
        // 🆕 Import risk-per-trade and stop-loss settings
        if (config.riskPerTradePct !== undefined) { setConfig({ riskPerTradePct: config.riskPerTradePct }); updatedFields.push(`risk → ${config.riskPerTradePct}%`); }
        if (config.stopLossPct !== undefined) { setConfig({ stopLossPct: config.stopLossPct }); updatedFields.push(`stop → ${config.stopLossPct}%`); }
        if (config.timeframe) { setConfig({ selectedTimeframe: config.timeframe as Timeframe }); updatedFields.push(`timeframe → ${config.timeframe}`); }
        setImportNotification({ type: 'info', message: `Configuration loaded (${updatedFields.join(', ')})`, timestamp: Date.now() });
      }
    } catch (err: unknown) {
      console.error('[Import Error]', err);
      setImportNotification({ type: 'error', message: err instanceof Error ? err.message : 'Invalid JSON file or import failed', timestamp: Date.now() });
    } finally { setIsImporting(false); e.target.value = ''; }
  };

  const handleLoadVersion = (versionId: string) => {
    const version = strategyVersions.find((v) => v.id === versionId);
    if (version) { setSelectedVersionId(versionId); try { const params = JSON.parse(version.paramsJson); for (const [key, value] of Object.entries(params)) updateParam(key, value as number); } catch (err) { console.warn('[StrategyConfig] Version parse failed:', err); } }
  };

  return (
    <div className="space-y-0">
      <ImportNotificationToast />
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
        <div>
          <h2 className="pepy-heading-lg m-0">{selectedStrategy?.name ?? 'Select a Strategy'}</h2>
          {selectedStrategy && (<p className="pepy-body-serif m-0 mt-2 max-w-[620px]">{selectedStrategy.description}</p>)}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button 
            onClick={handleRunBacktest} 
            disabled={isRunning || !selectedStrategyId}
            className={cn(
              'pepy-btn-primary',
              (isRunning || !selectedStrategyId) && 'opacity-50 pointer-events-none'
            )}
          >
            {isRunning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Running...
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                Run Backtest
              </>
            )}
          </button>
          <button onClick={handleReset} className="pepy-btn-outline !h-10 !px-3"><RotateCcw className="w-3.5 h-3.5" /></button>
          <button onClick={handleSaveVersion} className="pepy-btn-ghost !h-10 !px-3"><Save className="w-3.5 h-3.5" /><span className="hidden sm:inline">Save</span></button>
          <button onClick={handleExportJSON} className="pepy-btn-ghost !h-10 !px-3"><Download className="w-3.5 h-3.5" /><span className="hidden sm:inline">Export</span></button>
          <button onClick={() => fileInputRef.current?.click()} disabled={isImporting} className={cn("pepy-btn-ghost !h-10 !px-3", isImporting && "opacity-70 animate-pulse")}>
            {isImporting ? (<><Loader2 className="w-3.5 h-3.5 animate-spin" /><span className="hidden sm:inline">Importing...</span></>) : (<><Upload className="w-3.5 h-3.5" /><span className="hidden sm:inline">Import</span></>)}
          </button>
          <input ref={fileInputRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportJSON} />
        </div>
      </div>

      <div className="border-t border-b border-rule py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6 mb-8">
        <div className="flex items-center gap-3 pepy-code flex-1 min-w-0">
          <span className="text-muted-fg flex-none">$</span>
          <code className="flex-1 truncate">backtest {selectedStrategy?.id ?? 'strategy'} --symbol {selectedSymbol} --timeframe {selectedTimeframe} --from {startDate}</code>
        </div>
        <div className="hidden lg:block h-5 w-px bg-rule" />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="pepy-tag-green"><span className="inline-block h-2 w-2" style={{ background: '#1f5b40' }} />{selectedStrategy?.category ?? 'Custom'}</span>
          <span className="pepy-tag-blue"><Clock className="w-3 h-3 mr-1" />{TIMEFRAME_PRESETS.find(t => t.value === selectedTimeframe)?.label ?? selectedTimeframe}</span>
          {strategyVersions.length > 0 && (<span className="pepy-tag"><span className="inline-block h-2 w-2 bg-stem" />v{strategyVersions.length}</span>)}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-10 gap-y-5 mb-8">
        <div className="flex flex-col gap-1.5">
          <span className="pepy-label">Strategy</span>
          <Select value={selectedStrategyId || ''} onValueChange={selectStrategy}>
            <SelectTrigger className="w-full h-8 text-sm font-serif border-rule bg-transparent focus:border-ink rounded-md"><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>{strategies.map((s) => (<SelectItem key={s.id} value={s.id}><div className="flex items-center gap-2"><span>{s.name}</span>{s.category === 'Imported' && (<span className="text-[10px] px-1.5 py-0.5 bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded font-serif">IMPORTED</span>)}</div></SelectItem>))}</SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="pepy-label">Symbol</span>
          <SymbolCombobox value={selectedSymbol} onChange={(v) => setConfig({ selectedSymbol: v })} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="pepy-label">Timeframe</span>
          <Select value={selectedTimeframe} onValueChange={(v) => setConfig({ selectedTimeframe: v as Timeframe })}>
            <SelectTrigger className="w-full h-8 text-sm font-serif border-rule bg-transparent focus:border-ink rounded-md"><SelectValue /></SelectTrigger>
            <SelectContent>{TIMEFRAME_PRESETS.map((tf) => (<SelectItem key={tf.value} value={tf.value}><div className="flex items-center gap-2"><Clock className="w-3 h-3 text-muted-fg" /><span>{tf.label}</span><span className="text-[10px] text-muted-fg ml-1">{tf.description}</span></div></SelectItem>))}</SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="pepy-label">Start Date</span>
          <input type="date" value={startDate} onChange={(e) => setConfig({ startDate: e.target.value })} className="h-8 text-sm font-serif border border-rule bg-transparent px-3 focus:border-ink focus:outline-none rounded-md" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="pepy-label">End Date</span>
          <input type="date" value={endDate} onChange={(e) => setConfig({ endDate: e.target.value })} className="h-8 text-sm font-serif border border-rule bg-transparent px-3 focus:border-ink focus:outline-none rounded-md" />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-10 gap-y-5 mb-8">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between"><span className="pepy-label">Initial Capital</span><span className="pepy-value stem-text">${initialCapital.toLocaleString()}</span></div>
          <Slider value={[initialCapital]} min={10000} max={1000000} step={10000} onValueChange={([v]) => setConfig({ initialCapital: v })} />
        </div>
        {strategyVersions.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="pepy-label">Version</span>
            <Select value={selectedVersionId || ''} onValueChange={handleLoadVersion}>
              <SelectTrigger className="w-full h-8 text-xs font-serif border-rule bg-transparent rounded-md"><SelectValue placeholder="Select version..." /></SelectTrigger>
              <SelectContent>{strategyVersions.map((v) => (<SelectItem key={v.id} value={v.id}><span className="font-serif text-xs">v{v.version}</span><span className="pepy-label ml-2">{new Date(v.createdAt).toLocaleDateString()}</span></SelectItem>))}</SelectContent>
            </Select>
          </div>
        )}
      </div>

      {selectedStrategy && selectedStrategy.paramDefs.length > 0 && (
        <div className="mb-8">
          <div className="pepy-section-divider" />
          <div className="flex items-baseline gap-4 mb-4">
            <span className="pepy-label mr-2">Parameters</span>
            <div className="flex flex-wrap items-baseline gap-2 pepy-nav-text">
              {selectedStrategy.paramDefs.map((param, i) => (<span key={param.name} className="contents">{i > 0 && <span className="text-muted-fg">·</span>}<span className="text-ink">{param.label}: <span className="stem-text">{strategyParams[param.name] ?? param.defaultValue}</span></span></span>))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-10 gap-y-5">
            {selectedStrategy.paramDefs.map((param) => (
              <div key={param.name} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between"><span className="pepy-label">{param.label}</span><span className="pepy-value stem-text">{strategyParams[param.name] ?? param.defaultValue}</span></div>
                <Slider value={[strategyParams[param.name] ?? param.defaultValue]} min={param.min} max={param.max} step={param.step} onValueChange={([v]) => updateParam(param.name, v)} />
                <div className="flex justify-between pepy-label"><span>{param.min}</span><span>{param.max}</span></div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <button onClick={() => setShowAdvanced(!showAdvanced)} className="flex items-center gap-1.5 pepy-nav-text text-muted-fg hover:text-ink transition-colors">
          {showAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />} Advanced settings
        </button>
        {showAdvanced && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-10 gap-y-5 mt-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between"><span className="pepy-label">Commission / Trade</span><span className="pepy-value">${commissionPerTrade.toFixed(2)}</span></div>
              <Slider value={[commissionPerTrade]} min={0} max={10} step={0.5} onValueChange={([v]) => setConfig({ commissionPerTrade: v })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between"><span className="pepy-label">Slippage</span><span className="pepy-value">{(slippagePct * 100).toFixed(2)}%</span></div>
              <Slider value={[slippagePct * 1000]} min={0} max={10} step={0.5} onValueChange={([v]) => setConfig({ slippagePct: v / 1000 })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between"><span className="pepy-label">Position Size</span><span className="pepy-value">{positionSizePct}%</span></div>
              <div className="flex items-center gap-2">
                <Slider value={[positionSizePct]} min={0} max={100} step={1} onValueChange={([v]) => setConfig({ positionSizePct: v })} className="flex-1" />
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={positionSizePct}
                  onChange={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value) || 0)); setConfig({ positionSizePct: v }); }}
                  className="w-16 h-7 text-xs font-serif border border-rule bg-transparent px-1.5 text-right rounded-md focus:border-ink focus:outline-none"
                />
              </div>
            </div>
            {/* 🆕 Risk-per-trade sizing — when both > 0, overrides Position Size.
                 size = (equity × risk%) / (entry × stop%); trade exits at the stop. */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="pepy-label">Risk / Trade</span>
                <span className={cn('pepy-value', riskPerTradePct > 0 && stopLossPct > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-fg')}>
                  {riskPerTradePct > 0 && stopLossPct > 0 ? `${riskPerTradePct}%` : 'off'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Slider value={[riskPerTradePct]} min={0} max={100} step={0.25} onValueChange={([v]) => setConfig({ riskPerTradePct: v })} className="flex-1" />
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.25}
                  value={riskPerTradePct}
                  onChange={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value) || 0)); setConfig({ riskPerTradePct: v }); }}
                  className="w-16 h-7 text-xs font-serif border border-rule bg-transparent px-1.5 text-right rounded-md focus:border-ink focus:outline-none"
                />
              </div>
              <span className="pepy-label text-muted-fg">0 = use Position Size · Set % of equity to risk per trade</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="pepy-label">Stop Loss</span>
                <span className={cn('pepy-value', riskPerTradePct > 0 && stopLossPct > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-fg')}>
                  {stopLossPct > 0 ? `${stopLossPct}%` : 'off'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Slider value={[stopLossPct]} min={0} max={100} step={0.25} onValueChange={([v]) => setConfig({ stopLossPct: v })} className="flex-1" />
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.25}
                  value={stopLossPct}
                  onChange={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value) || 0)); setConfig({ stopLossPct: v }); }}
                  className="w-16 h-7 text-xs font-serif border border-rule bg-transparent px-1.5 text-right rounded-md focus:border-ink focus:outline-none"
                />
              </div>
              <span className="pepy-label text-muted-fg">Adverse % move that triggers the stop. Set Risk + SL to enable risk-based sizing</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="pepy-label">Take Profit</span>
                <span className={cn('pepy-value', takeProfitR > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-fg')}>
                  {takeProfitR > 0 ? `${takeProfitR}R` : 'off'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Slider value={[takeProfitR]} min={0} max={10} step={0.5} onValueChange={([v]) => setConfig({ takeProfitR: v })} className="flex-1" />
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={takeProfitR}
                  onChange={(e) => { const v = Math.min(10, Math.max(0, Number(e.target.value) || 0)); setConfig({ takeProfitR: v }); }}
                  className="w-16 h-7 text-xs font-serif border border-rule bg-transparent px-1.5 text-right rounded-md focus:border-ink focus:outline-none"
                />
              </div>
              <span className="pepy-label text-muted-fg">Exit at N× risk distance (e.g. 2R = 2× stop distance)</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}