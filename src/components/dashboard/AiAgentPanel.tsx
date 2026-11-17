'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Sparkles, Code, Info, Zap, AlertTriangle } from 'lucide-react';

export function AiAgentPanel() {
  const {
    aiGeneratedStrategy,
    setAiGeneratedStrategy,
    isAiGenerating,
    setIsAiGenerating,
    aiExplanation,
    setAiExplanation,
    setError,
  } = useAppStore();

  const [description, setDescription] = useState('');
  const [activeView, setActiveView] = useState<'generate' | 'explain'>('generate');

  const generateStrategy = async () => {
    if (!description.trim()) return;
    setIsAiGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/generate-strategy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Strategy generation failed');
      }

      const data = await res.json();
      setAiGeneratedStrategy(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI generation error');
    } finally {
      setIsAiGenerating(false);
    }
  };

  const explainStrategy = async () => {
    if (!aiGeneratedStrategy && !description.trim()) return;
    setIsAiGenerating(true);
    try {
      const strategyId = aiGeneratedStrategy?.strategy_id || '';
      const code = aiGeneratedStrategy?.code || '';

      const res = await fetch('/api/ai/explain-strategy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy_id: strategyId, code }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Explanation failed');
      }

      const data = await res.json();
      setAiExplanation(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI explanation error');
    } finally {
      setIsAiGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── Generator ── */}
      <Card>
        <CardHeader>
          <CardTitle className="pepy-heading flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-stem" />
            AI Strategy Generator
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="pepy-body text-sm">
            Describe your trading strategy in plain English. The AI agent will generate executable strategy code with proper indicators, entry/exit logic, and default parameters. Supports mean reversion, trend following, breakout, and volatility strategies.
          </p>

          <div>
            <span className="pepy-label">Strategy Description</span>
            <Textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="e.g., 'A mean reversion strategy that buys when RSI is below 30 and sells when above 70, with a 14-period RSI and Bollinger Band confirmation'"
              className="min-h-[100px] font-serif text-sm bg-transparent border-rule"
            />
          </div>

          <div className="flex gap-2">
            <Button onClick={generateStrategy} disabled={isAiGenerating || !description.trim()} className="bg-stem hover:bg-stem/90">
              {isAiGenerating && activeView === 'generate' ? (
                <><Zap className="h-4 w-4 animate-pulse mr-2" />Generating...</>
              ) : (
                <><Sparkles className="h-4 w-4 mr-2" />Generate Strategy</>
              )}
            </Button>
            {aiGeneratedStrategy && (
              <Button variant="outline" onClick={explainStrategy} disabled={isAiGenerating}>
                <><Info className="h-4 w-4 mr-2" />Explain</>
              </Button>
            )}
          </div>

          {/* Quick suggestions */}
          <div className="flex flex-wrap gap-2">
            <span className="pepy-label text-[10px]">Try:</span>
            {[
              'RSI mean reversion with oversold at 25',
              'Trend following with MA crossover and ADX filter',
              'Volatility breakout after Bollinger squeeze',
              'Momentum breakout on 20-day highs',
            ].map(suggestion => (
              <button
                key={suggestion}
                onClick={() => setDescription(suggestion)}
                className="pepy-tag-blue text-[10px] cursor-pointer hover:opacity-80"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ── Generated Strategy ── */}
      {aiGeneratedStrategy && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <Code className="h-5 w-5 text-stem" />
              Generated Strategy
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <span className="pepy-label">Name</span>
                <span className="pepy-value text-sm">{aiGeneratedStrategy.name}</span>
              </div>
              <div>
                <span className="pepy-label">Category</span>
                <span className="pepy-value text-sm">{aiGeneratedStrategy.category}</span>
              </div>
              <div>
                <span className="pepy-label">Confidence</span>
                <span className={`pepy-value text-sm ${(aiGeneratedStrategy.confidence ?? 0) > 0.7 ? 'profit-text' : 'loss-text'}`}>
                  {((aiGeneratedStrategy.confidence ?? 0) * 100).toFixed(0)}%
                </span>
              </div>
              <div>
                <span className="pepy-label">Template</span>
                <span className="pepy-value text-sm">{aiGeneratedStrategy.template_matched}</span>
              </div>
            </div>

            {/* Extracted params */}
            {aiGeneratedStrategy.params && Object.keys(aiGeneratedStrategy.params).length > 0 && (
              <div>
                <span className="pepy-label">Extracted Parameters</span>
                <div className="flex flex-wrap gap-2 mt-1">
                  {Object.entries(aiGeneratedStrategy.params).map(([k, v]) => (
                    <Badge key={k} variant="outline" className="font-serif text-[10px]">
                      {k}: {String(v)}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Code */}
            <div>
              <span className="pepy-label">Strategy Code</span>
              <pre className="mt-2 p-4 bg-ink/5 dark:bg-ink/20 border border-rule overflow-x-auto text-xs font-serif leading-relaxed">
                <code>{aiGeneratedStrategy.code}</code>
              </pre>
            </div>

            {/* Warnings */}
            {aiGeneratedStrategy.warnings?.length > 0 && (
              <div className="p-3 border border-amber-500/30 bg-amber-500/5">
                {aiGeneratedStrategy.warnings.map((w: string, i: number) => (
                  <div key={i} className="flex items-center gap-2 text-amber-600 text-sm">
                    <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                    {w}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Explanation ── */}
      {aiExplanation && (
        <Card>
          <CardHeader>
            <CardTitle className="pepy-heading flex items-center gap-2">
              <Info className="h-5 w-5 text-stem" />
              Strategy Explanation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <span className="pepy-label">Summary</span>
              <p className="pepy-body text-sm mt-1">{aiExplanation.summary}</p>
            </div>
            <div>
              <span className="pepy-label">Indicators Used</span>
              <div className="flex flex-wrap gap-2 mt-1">
                {aiExplanation.indicators_used?.map((ind: string) => (
                  <Badge key={ind} variant="outline" className="text-[10px]">{ind}</Badge>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <span className="pepy-label">Entry Logic</span>
                <p className="pepy-body text-xs mt-1">{aiExplanation.entry_logic}</p>
              </div>
              <div>
                <span className="pepy-label">Exit Logic</span>
                <p className="pepy-body text-xs mt-1">{aiExplanation.exit_logic}</p>
              </div>
              <div>
                <span className="pepy-label">Risk Profile</span>
                <p className="pepy-body text-xs mt-1">{aiExplanation.risk_profile}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
