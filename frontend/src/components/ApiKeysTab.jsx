import React, { useEffect, useState, useCallback } from "react";
import { Key, Copy, Check, Trash2, Terminal } from "lucide-react";

const AVAILABLE_SCOPES = ["run:read", "agent:execute"];

export default function ApiKeysTab({ selectedCampaignId }) {
  const [keys, setKeys] = useState([]);
  const [keyName, setKeyName] = useState("");
  const [scopes, setScopes] = useState(["run:read", "agent:execute"]);
  const [createdKey, setCreatedKey] = useState(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);

  const fetchKeys = useCallback(async () => {
    const resp = await fetch("/api/keys", { headers: { "X-Internal-UI": "true" } });
    const data = await resp.json();
    setKeys(data.keys || []);
  }, []);

  useEffect(() => {
    fetchKeys();
  }, [fetchKeys]);

  const toggleScope = (sc) => {
    setScopes((prev) => (prev.includes(sc) ? prev.filter((s) => s !== sc) : [...prev, sc]));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!keyName.trim() || loading) return;
    setLoading(true);
    try {
      const resp = await fetch("/api/keys", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-UI": "true",
        },
        body: JSON.stringify({ key_name: keyName.trim(), scopes }),
      });
      const data = await resp.json();
      setCreatedKey(data);
      setKeyName("");
      await fetchKeys();
    } finally {
      setLoading(false);
    }
  };

  const handleRevoke = async (keyId) => {
    await fetch(`/api/keys/${keyId}`, {
      method: "DELETE",
      headers: { "X-Internal-UI": "true" },
    });
    await fetchKeys();
  };

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const sampleKey = createdKey?.raw_key || "mba_live_your_secret_key";
  const cid = selectedCampaignId || "CAMP_001";
  const curlSnippet = `curl -X POST "http://127.0.0.1:8000/api/v1/campaigns/${cid}/allocate" \\\n  -H "X-API-Key: ${sampleKey}"`;
  const pySnippet = `import requests\n\nresp = requests.post(\n    "http://127.0.0.1:8000/api/v1/campaigns/${cid}/allocate",\n    headers={"X-API-Key": "${sampleKey}"},\n)\nprint(resp.json())`;

  return (
    <div className="flex-1 overflow-y-auto px-6 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Create Key Card */}
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-5">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100 mb-3">
            <Key className="w-3.5 h-3.5 text-zinc-500" />
            GENERATE API KEY
          </div>

          <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block font-mono text-[11px] text-zinc-500 mb-1">Key Name</label>
              <input
                type="text"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="e.g., Production Webhook or Zapier"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
            </div>

            <div className="flex items-center gap-3 pb-1.5">
              {AVAILABLE_SCOPES.map((sc) => (
                <label key={sc} className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-700 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scopes.includes(sc)}
                    onChange={() => toggleScope(sc)}
                    className="rounded border-zinc-400"
                  />
                  {sc}
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading || !keyName.trim()}
              className="px-4 py-1.5 rounded-md text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40 transition"
            >
              {loading ? "Generating..." : "Create Secret Key"}
            </button>
          </form>

          {createdKey && (
            <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/5 p-3.5 text-xs space-y-2">
              <div className="font-semibold text-amber-700 dark:text-amber-300">
                Copy this secret key now—it will not be shown again.
              </div>
              <div className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-3 py-2 font-mono text-[11px] text-emerald-300">
                <span className="truncate">{createdKey.raw_key}</span>
                <button
                  onClick={() => handleCopy(createdKey.raw_key)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 shrink-0"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Active Keys Table */}
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 font-mono text-xs font-semibold">
            API KEYS ({keys.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono tabular-nums">
              <thead className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                <tr>
                  <th className="py-2 px-4">NAME</th>
                  <th className="py-2 px-3">PREFIX</th>
                  <th className="py-2 px-3">SCOPES</th>
                  <th className="py-2 px-3">REQUESTS</th>
                  <th className="py-2 px-3">LAST USED</th>
                  <th className="py-2 px-3">STATUS</th>
                  <th className="py-2 px-4 text-right">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {keys.map((k) => (
                  <tr key={k.key_id}>
                    <td className="py-2.5 px-4 font-sans font-medium text-zinc-900 dark:text-zinc-100">
                      {k.key_name}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-500">{k.key_prefix}...</td>
                    <td className="py-2.5 px-3 text-[11px] text-zinc-500">{(k.scopes || []).join(", ")}</td>
                    <td className="py-2.5 px-3">{k.request_count}</td>
                    <td className="py-2.5 px-3 text-zinc-500">{k.last_used_at || "Never"}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded ${
                          k.is_active
                            ? "bg-emerald-500/15 text-emerald-500"
                            : "bg-rose-500/15 text-rose-500"
                        }`}
                      >
                        {k.is_active ? "ACTIVE" : "REVOKED"}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {k.is_active && (
                        <button
                          onClick={() => handleRevoke(k.key_id)}
                          className="inline-flex items-center gap-1 text-[11px] text-rose-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {keys.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-5 text-center font-sans text-zinc-500">
                      No API keys generated yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Dynamic Code Snippets */}
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-5 space-y-3">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <Terminal className="w-3.5 h-3.5 text-zinc-500" />
            INTEGRATION SNIPPETS ({cid})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <div className="font-mono text-[11px] text-zinc-500 mb-1">cURL</div>
              <pre className="p-3 rounded bg-zinc-950 text-zinc-200 text-[11px] font-mono overflow-x-auto">
                {curlSnippet}
              </pre>
            </div>
            <div>
              <div className="font-mono text-[11px] text-zinc-500 mb-1">Python (requests)</div>
              <pre className="p-3 rounded bg-zinc-950 text-zinc-200 text-[11px] font-mono overflow-x-auto">
                {pySnippet}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
