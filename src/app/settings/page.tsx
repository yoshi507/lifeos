"use client";

import { useRef, useState } from "react";
import { useLifeStore } from "@/store/useLifeStore";
import { useTheme } from "next-themes";
import { useAuth } from "@/hooks/useAuth";
import { useRouter } from "next/navigation";
import { supabase, isSupabaseConfigured } from "@/lib/supabase/client";
import {
  createBackup,
  validateBackup,
  importBackup,
  countData,
  backupFilename,
  MAX_BACKUP_BYTES,
  type LifeData,
} from "@/lib/backup";
import { syncNow, useSyncStatus } from "@/lib/sync";
import {
  Settings as SettingsIcon,
  User,
  Palette,
  Database,
  Trash2,
  LogOut,
  Key,
  Mail,
  Download,
  Upload,
  RefreshCw,
  Cloud,
  Smartphone,
  Monitor,
  Apple,
} from "lucide-react";

export default function SettingsPage() {
  const { settings, updateSettings, getLifeData, replaceData } = useLifeStore();
  const syncStatus = useSyncStatus();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{
    data: LifeData;
    exportedAt?: string;
    warnings: string[];
    fileName: string;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const { theme, setTheme } = useTheme();
  const { user, signOut } = useAuth();
  const router = useRouter();

  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogout = async () => {
    await signOut();
    router.push("/login");
  };

  const handleChangeEmail = async () => {
    if (!newEmail.trim() || !supabase) return;
    setLoading(true);
    setError("");
    setMessage("");
    const { error } = await supabase.auth.updateUser({ email: newEmail.trim() });
    setLoading(false);
    if (error) {
      setError(error.message);
    } else {
      setMessage("Confirmation email sent to your new address. Please check your inbox.");
      setNewEmail("");
    }
  };

  const handleChangePassword = async () => {
    if (!supabase) return;
    if (!newPassword || newPassword.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    setError("");
    setMessage("");
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setLoading(false);
    if (error) {
      setError(error.message);
    } else {
      setMessage("Password updated successfully!");
      setNewPassword("");
      setConfirmPassword("");
    }
  };

  const handleExportBackup = () => {
    const backup = createBackup(getLifeData());
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = backupFilename();
    a.click();
    URL.revokeObjectURL(url);
    setMessage("Backup downloaded. Keep it somewhere safe — it contains all your LifeOS data.");
    setError("");
  };

  const handleImportFile = async (file: File) => {
    setMessage("");
    setError("");
    if (file.size > MAX_BACKUP_BYTES) {
      setError("That file is too large to be a LifeOS backup (max 10 MB).");
      return;
    }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const result = validateBackup(parsed);
      if (!result.ok || !result.data) {
        setError(`Could not import: ${result.errors.join(" ")}`);
        return;
      }
      setPendingImport({
        data: result.data,
        exportedAt: result.exportedAt,
        warnings: result.warnings,
        fileName: file.name,
      });
    } catch {
      setError("Could not import: that file is not valid JSON.");
    }
  };

  const applyImport = (mode: "merge" | "replace") => {
    if (!pendingImport) return;
    if (
      mode === "replace" &&
      !confirm(
        "Replace ALL current LifeOS data with this backup? Anything not in the backup will be removed from this device. Tip: export a backup first."
      )
    ) {
      return;
    }
    replaceData(importBackup(getLifeData(), pendingImport.data, mode));
    setPendingImport(null);
    setMessage(
      mode === "merge"
        ? "Backup merged in. Newer items won; nothing local was removed."
        : "Backup restored — current data replaced."
    );
    setError("");
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    await syncNow();
    setSyncing(false);
  };

  const pendingCounts = pendingImport ? countData(pendingImport.data) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <SettingsIcon className="h-6 w-6 text-indigo-600" /> Settings
        </h1>
        <p className="text-sm text-zinc-500">Customise your LifeOS experience</p>
      </div>

      {message && (
        <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </div>
      )}

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <User className="h-4 w-4" /> Profile
        </div>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Display name</label>
            <input
              value={settings.name}
              onChange={(e) => updateSettings({ name: e.target.value })}
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Current email</label>
            <input
              value={user?.email || ""}
              disabled
              type="email"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-100 px-4 py-2.5 text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800"
            />
          </div>
          {user && (
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Mail className="h-4 w-4" /> Change Email
        </div>
        <div className="space-y-3">
          <input
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="New email address"
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-800"
          />
          <button
            onClick={handleChangeEmail}
            disabled={loading || !newEmail}
            className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            Update email
          </button>
        </div>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Key className="h-4 w-4" /> Change Password
        </div>
        <div className="space-y-3">
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 6 characters)"
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-800"
          />
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password"
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-800"
          />
          <button
            onClick={handleChangePassword}
            disabled={loading || !newPassword}
            className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            Update password
          </button>
        </div>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Palette className="h-4 w-4" /> Appearance
        </div>
        <div className="flex gap-2">
          {(["light", "dark", "system"] as const).map((t) => (
            <button
              key={t}
              onClick={() => {
                setTheme(t);
                updateSettings({ theme: t });
              }}
              className={`flex-1 rounded-xl border py-2.5 text-sm font-medium capitalize transition ${
                theme === t
                  ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  : "border-zinc-200 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Download className="h-4 w-4" /> Download the App
        </div>
        <p className="mb-4 text-sm text-zinc-500">
          LifeOS is a Progressive Web App. Install it on your device for the best experience.
        </p>
        <div className="space-y-3 rounded-xl bg-indigo-50 p-4 text-sm dark:bg-indigo-950/40">
          <p className="font-medium text-indigo-800 dark:text-indigo-200">How to install:</p>
          <ul className="list-disc space-y-1 pl-5 text-indigo-700 dark:text-indigo-300">
            <li><strong>Android (Chrome)</strong>: Tap the menu (⋮) → “Install app” or “Add to Home screen”</li>
            <li><strong>iPhone (Safari)</strong>: Tap the Share button → “Add to Home Screen”</li>
            <li><strong>Windows / Mac</strong>: In Chrome/Edge click the install icon in the address bar</li>
          </ul>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm font-medium dark:border-zinc-700 dark:bg-zinc-800">
            <Monitor className="h-5 w-5 text-indigo-600" />
            Windows
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm font-medium dark:border-zinc-700 dark:bg-zinc-800">
            <Apple className="h-5 w-5 text-indigo-600" />
            macOS
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm font-medium dark:border-zinc-700 dark:bg-zinc-800">
            <Smartphone className="h-5 w-5 text-indigo-600" />
            iOS
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm font-medium dark:border-zinc-700 dark:bg-zinc-800">
            <Smartphone className="h-5 w-5 text-indigo-600" />
            Android
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Cloud className="h-4 w-4" /> Cloud Sync
        </div>
        {!isSupabaseConfigured ? (
          <p className="text-sm text-zinc-500">
            Cloud sync is not configured on this deployment, so LifeOS is in
            local-only mode: data lives on this device. Use the backup below
            to move or protect it.
          </p>
        ) : !user ? (
          <p className="text-sm text-zinc-500">
            You are not signed in, so data stays on this device. Sign in to
            sync it to your account.
          </p>
        ) : (
          <>
            <p className="mb-4 text-sm text-zinc-500">
              Signed in as {user.email}. Changes sync automatically; if you
              go offline they are kept on this device and sync on reconnect.
            </p>
            <p className="mb-4 text-sm">
              <span className="font-medium">Status:</span> {syncStatus.message}
              {syncStatus.lastSyncedAt && (
                <span className="text-zinc-500">
                  {" "}
                  Last synced {new Date(syncStatus.lastSyncedAt).toLocaleString()}.
                </span>
              )}
            </p>
            <button
              onClick={handleSyncNow}
              disabled={syncing || syncStatus.state === "syncing"}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} /> Sync now
            </button>
          </>
        )}
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Database className="h-4 w-4" /> Backup
        </div>
        <p className="mb-4 text-sm text-zinc-500">
          Export everything (tasks, events, notes, goals, habits, lists,
          reminders and settings) as one JSON file, or import a backup from
          another device. Merging is non-destructive: the newer copy of each
          item wins and nothing local is removed.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={handleExportBackup}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Download className="h-4 w-4" /> Export backup
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
          >
            <Upload className="h-4 w-4" /> Import backup…
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = "";
            }}
          />
        </div>
        {pendingImport && pendingCounts && (
          <div className="mt-4 rounded-xl bg-indigo-50 p-4 text-sm dark:bg-indigo-950/40">
            <p className="font-medium text-indigo-800 dark:text-indigo-200">
              {pendingImport.fileName}
              {pendingImport.exportedAt &&
                ` · exported ${new Date(pendingImport.exportedAt).toLocaleString()}`}
            </p>
            <p className="mt-1 text-indigo-700 dark:text-indigo-300">
              {Object.entries(pendingCounts)
                .map(([k, v]) => `${v} ${k}`)
                .join(" · ")}
            </p>
            {pendingImport.warnings.map((w) => (
              <p key={w} className="mt-1 text-amber-700 dark:text-amber-300">
                {w}
              </p>
            ))}
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                onClick={() => applyImport("merge")}
                className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Merge into my data
              </button>
              <button
                onClick={() => applyImport("replace")}
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400"
              >
                Replace everything
              </button>
              <button
                onClick={() => setPendingImport(null)}
                className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          <Trash2 className="h-4 w-4" /> Local Data
        </div>
        <p className="mb-4 text-sm text-zinc-500">
          Clears LifeOS data stored on this device.
          {isSupabaseConfigured && user
            ? " Anything already synced stays in your account and will download again."
            : " Export a backup first if you want to keep it."}
        </p>
        <button
          onClick={() => {
            if (confirm("Clear all LifeOS data on this device?")) {
              localStorage.removeItem("lifeos-storage-v3");
              localStorage.removeItem("lifeos-last-synced-at");
              window.location.reload();
            }
          }}
          className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
        >
          <Trash2 className="h-4 w-4" /> Clear local data
        </button>
      </section>

      <p className="text-center text-xs text-zinc-400">
        LifeOS v1.0 · Built for the £1 Million App Challenge 🚀
      </p>
    </div>
  );
}
