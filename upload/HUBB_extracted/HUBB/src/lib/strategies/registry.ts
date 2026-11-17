// ============================================================
// QuantForge – Strategy Registry (FILE-PERSISTENT VERSION)
// FIX: Custom strategies are saved to JSON file so they persist
// across different API route requests (Next.js serverless)
// ============================================================

import type { StrategyDefinition } from '@/lib/backtest/types';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

import {
  rsiStrategy,
  bollingerStrategy,
  macdStrategy,
  maCrossStrategy,
  atrTrendStrategy,
  momentumStrategy,
  volatilityBreakoutStrategy,
  pairsTradingStrategy,
  sarSqueezeEmaStrategy,
} from './definitions';

// ── File persistence path ──────────────────────────────────────

const DATA_DIR = join(process.cwd(), '.data');
const STRATEGIES_FILE = join(DATA_DIR, 'custom-strategies.json');

/** Ensure .data directory exists */
function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
}

/** Load custom strategies from JSON file */
function loadCustomStrategiesFromFile(): StrategyDefinition[] {
  try {
    if (!existsSync(STRATEGIES_FILE)) {
      return [];
    }
    const raw = readFileSync(STRATEGIES_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    console.log(`[Registry] Loaded ${parsed.length} custom strategies from file`);
    return parsed;
  } catch (err) {
    console.error('[Registry] Error loading custom strategies from file:', err);
    return [];
  }
}

/** Save custom strategies to JSON file */
function saveCustomStrategiesToFile(strategies: StrategyDefinition[]): void {
  try {
    ensureDataDir();
    // Strip the generate function (can't serialize) - we'll rebuild it
    const serializable = strategies.map(({ generate, ...rest }) => ({
      ...rest,
      _serialized: true,
      _savedAt: new Date().toISOString(),
    }));
    writeFileSync(STRATEGIES_FILE, JSON.stringify(serializable, null, 2));
    console.log(`[Registry] Saved ${strategies.length} custom strategies to file`);
  } catch (err) {
    console.error('[Registry] Error saving custom strategies to file:', err);
  }
}

// ── All registered BUILT-IN strategies ─────────────────────────

export const allStrategies: StrategyDefinition[] = [
  rsiStrategy,
  bollingerStrategy,
  macdStrategy,
  maCrossStrategy,
  atrTrendStrategy,
  momentumStrategy,
  volatilityBreakoutStrategy,
  pairsTradingStrategy,
  sarSqueezeEmaStrategy,
];

// ── Dynamically imported CUSTOM strategies (file-persistent) ────

// Load from file on module init
let customStrategies: StrategyDefinition[] = loadCustomStrategiesFromFile();

// In-memory store for generate functions (can't serialize functions)
const generateFunctions = new Map<string, (bars: any[], params: any) => any[]>();

// ── Lookup by ID (checks both built-in and custom) ──────────────

export function getStrategyById(id: string): StrategyDefinition | undefined {
  // Check built-in first
  const builtIn = allStrategies.find((s) => s.id === id);
  if (builtIn) return builtIn;
  
  // Then check custom
  const custom = customStrategies.find((s) => s.id === id);
  if (custom) {
    // If generate function was stored separately, reattach it
    const genFn = generateFunctions.get(id);
    if (genFn && !custom.generate) {
      return { ...custom, generate: genFn };
    }
    return custom;
  }
  
  return undefined;
}

// ── Get all built-in strategies ─────────────────────────────────

export function getAllStrategies(): StrategyDefinition[] {
  return [...allStrategies];
}

// ── Get only custom/imported strategies ─────────────────────────

export function getCustomStrategies(): StrategyDefinition[] {
  return [...customStrategies];
}

// ── Get ALL strategies (built-in + custom) ──────────────────────

export function getAllStrategiesWithCustom(): StrategyDefinition[] {
  return [...allStrategies, ...customStrategies];
}

// ── Register a new custom strategy (from import) ─────────────────

export function registerCustomStrategy(strategy: StrategyDefinition): void {
  // Prevent duplicates
  const exists = customStrategies.some((s) => s.id === strategy.id);
  if (!exists) {
    customStrategies.push(strategy);
    
    // Store generate function separately (can't serialize to JSON)
    if (strategy.generate) {
      generateFunctions.set(strategy.id, strategy.generate);
    }
    
    // Persist to file
    saveCustomStrategiesToFile(customStrategies);
    
    console.log(`[Registry] Registered custom strategy: ${strategy.id} (total: ${customStrategies.length})`);
  } else {
    console.log(`[Registry] Strategy ${strategy.id} already registered, skipping`);
  }
}

// ── Unregister a custom strategy ─────────────────────────────────

export function unregisterCustomStrategy(id: string): boolean {
  const index = customStrategies.findIndex((s) => s.id === id);
  if (index === -1) return false;
  
  customStrategies.splice(index, 1);
  generateFunctions.delete(id);
  
  // Update file
  saveCustomStrategiesToFile(customStrategies);
  
  console.log(`[Registry] Unregistered custom strategy: ${id}`);
  return true;
}

// ── Clear all custom strategies ──────────────────────────────────

export function clearCustomStrategies(): void {
  customStrategies = [];
  generateFunctions.clear();
  saveCustomStrategiesToFile([]);
  console.log('[Registry] Cleared all custom strategies');
}

// ── Get unique categories ───────────────────────────────────────

export function getStrategyCategories(): string[] {
  const categories = new Set(allStrategies.map((s) => s.category));
  customStrategies.forEach((s) => categories.add(s.category));
  return Array.from(categories);
}

// ── Group strategies by category ─────────────────────────────────

export function getStrategiesByCategory(): Map<string, StrategyDefinition[]> {
  const map = new Map<string, StrategyDefinition[]>();

  for (const strategy of [...allStrategies, ...customStrategies]) {
    const list = map.get(strategy.category);
    if (list) {
      list.push(strategy);
    } else {
      map.set(strategy.category, [strategy]);
    }
  }

  return map;
}

// ── Debug helper: reload strategies from file (for testing) ─────

export function reloadStrategiesFromFile(): void {
  customStrategies = loadCustomStrategiesFromFile();
  console.log(`[Registry] Reloaded ${customStrategies.length} strategies from file`);
}