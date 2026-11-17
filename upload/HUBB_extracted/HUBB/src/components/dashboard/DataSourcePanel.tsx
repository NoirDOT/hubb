import { useState } from 'react';
import { Database, Eye, EyeOff } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface DataSourcePanelProps {
  selectedSymbol?: string;
}

const SOURCES = ['yfinance', 'alpaca', 'mt5', 'synthetic'] as const;

export function DataSourcePanel({ selectedSymbol }: DataSourcePanelProps) {
  const [source, setSource] = useState<string>('yfinance');
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);

  const handleTest = () => {
    setTesting(true);
    setTimeout(() => setTesting(false), 2000);
  };

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Database className="h-5 w-5" />
        <h3 className="font-semibold text-card-foreground">Data Source</h3>
        {selectedSymbol && (
          <span className="ml-auto text-xs text-muted-foreground">{selectedSymbol}</span>
        )}
      </div>

      <label className="mb-1 block text-sm text-muted-foreground">Provider</label>
      <Select value={source} onValueChange={setSource}>
        <SelectTrigger className="mb-4 w-full">
          <SelectValue placeholder="Select provider" />
        </SelectTrigger>
        <SelectContent>
          {SOURCES.map((s) => (
            <SelectItem key={s} value={s}>{s}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <label className="mb-1 block text-sm text-muted-foreground">API Key</label>
      <div className="mb-3 flex gap-2">
        <input
          type={showKey ? 'text' : 'password'}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          className="flex-1 rounded-lg border border-input bg-input/30 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
          placeholder="Enter API key"
        />
        <button onClick={() => setShowKey(!showKey)} className="text-muted-foreground hover:text-foreground">
          {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>

      <label className="mb-1 block text-sm text-muted-foreground">API Secret</label>
      <input
        type="password"
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        className="mb-4 w-full rounded-lg border border-input bg-input/30 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
        placeholder="Enter secret"
      />

      <button
        onClick={handleTest}
        disabled={testing}
        className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
      >
        {testing ? 'Testing…' : 'Test Connection'}
      </button>
    </div>
  );
}
