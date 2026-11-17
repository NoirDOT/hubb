"""Quick test runner — runs 2 strategies end-to-end to verify pipeline + estimate runtime."""
import sys, os, json, time
sys.path.insert(0, "/home/z/my-project/scripts")
os.makedirs("/home/z/my-project/work/results", exist_ok=True)

from run_all import run_strategy_battery
from catalog import EA_STRATEGIES

# Pick a few representative strategies for the smoke test
TEST_SUBSET = [
    next(s for s in EA_STRATEGIES if s["id"] == "SMA_Cross_GBPUSD_D1"),
    next(s for s in EA_STRATEGIES if s["id"] == "Turtle_Momentum_BTCUSD_D1"),
    next(s for s in EA_STRATEGIES if s["id"] == "21DMA_Structure_XAUUSD_D1"),
]

t0 = time.time()
for s in TEST_SUBSET:
    print(f"\n>>> {s['id']}")
    t1 = time.time()
    result = run_strategy_battery(s)
    print(f"    took {time.time()-t1:.1f}s")
    if result:
        with open(f"/home/z/my-project/work/results/_test_{s['id']}.json", "w") as f:
            json.dump(result, f, indent=2, default=str)

print(f"\nTotal: {time.time()-t0:.1f}s for {len(TEST_SUBSET)} strategies")
print(f"Estimated full 22-strategy run: {(time.time()-t0)/len(TEST_SUBSET)*22/60:.1f} minutes")
