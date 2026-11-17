'use client';

/**
 * SymbolCombobox — searchable symbol picker.
 *
 * Replaces the old plain <Select> dropdown in StrategyConfigPanel.
 * Features:
 *  - Type any variation: "EURUSD", "EUR/USD", "EUR-USD", "EURUSD.X", "gold",
 *    "btc" — the resolver normalizes and matches against the symbol database.
 *  - Shows asset-class badge + description for each result.
 *  - Falls back to free-text: if the typed query doesn't match anything, the
 *    user can still use it as a custom symbol (passed straight to the backtest).
 *  - Keyboard navigable (arrow keys + enter) via the Command primitive.
 */

import { useState, useRef, useEffect } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { assetClassColor, type SymbolEntry } from '@/lib/backtest/symbol-db';
import { Search, Check, ChevronsUpDown } from 'lucide-react';

interface SymbolComboboxProps {
  value: string;
  onChange: (symbol: string) => void;
  className?: string;
}

export function SymbolCombobox({ value, onChange, className }: SymbolComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SymbolEntry[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced search — hit the API 200ms after the user stops typing.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const url = query
          ? `/api/symbols?q=${encodeURIComponent(query)}`
          : '/api/symbols';
        const res = await fetch(url);
        const data = await res.json();
        setResults(data.symbols ?? []);
      } catch {
        setResults([]);
      }
    }, 200);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const handleSelect = (symbol: string) => {
    onChange(symbol);
    setOpen(false);
    setQuery('');
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls="symbol-combobox-listbox"
          aria-haspopup="listbox"
          className={cn(
            'flex h-8 w-full items-center justify-between rounded-md border border-rule bg-transparent px-3 text-sm font-serif',
            'focus:border-ink focus:outline-none',
            'hover:border-ink/40 transition-colors',
            className,
          )}
        >
          <span className="truncate">{value || 'Search symbol…'}</span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[380px] p-0" align="start">
        <Command shouldFilter={false}>
          <div className="flex items-center border-b border-border px-3">
            <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="Type EURUSD, EUR/USD, gold, BTC…"
              className="h-9 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <CommandList id="symbol-combobox-listbox" role="listbox" className="max-h-72 overflow-y-auto">
            <CommandEmpty>
              {query ? (
                <button
                  type="button"
                  onClick={() => handleSelect(query.toUpperCase().replace(/[\/\-.\s=_]/g, ''))}
                  className="w-full px-3 py-2 text-left text-xs text-muted-foreground hover:bg-accent"
                >
                  No matches — use <span className="font-serif font-semibold text-foreground">{query.toUpperCase()}</span> as a custom symbol
                </button>
              ) : (
                'Start typing to search…'
              )}
            </CommandEmpty>
            {results.length > 0 && (
              <CommandGroup>
                {results.map((entry) => (
                  <CommandItem
                    key={entry.symbol}
                    value={entry.symbol}
                    onSelect={() => handleSelect(entry.symbol)}
                    className="flex items-start gap-2 px-3 py-2"
                  >
                    <div className="flex w-20 shrink-0 flex-col gap-0.5">
                      <span className="font-serif text-xs font-semibold">{entry.symbol}</span>
                      <span className={cn('inline-block w-fit rounded px-1 py-0.5 text-[9px] font-medium uppercase', assetClassColor(entry.assetClass))}>
                        {entry.assetClass}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="truncate text-xs font-medium text-foreground">{entry.name}</div>
                      <div className="truncate text-[11px] text-muted-foreground">{entry.description}</div>
                    </div>
                    <Check
                      className={cn(
                        'h-3.5 w-3.5 shrink-0',
                        value === entry.symbol ? 'opacity-100' : 'opacity-0',
                      )}
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
