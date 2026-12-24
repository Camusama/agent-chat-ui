"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

type VaultEntry = {
  id: string;
  label: string;
  username_hint: string;
  bound_origin: string;
  status: string;
};

/**
 * 左下角的“安全盒设置”：用户本人在这里往安全盒里写凭证。
 * 密码只从这个表单经 Next 服务端路由直达 authd 写入面，
 * 不经过 agent、不经过 LangGraph 后端、不留在浏览器状态里（提交后即清空）。
 * 列表只显示标签和打码账号，因为盒子本来就没有“读出明文”的接口。
 */
export function VaultSettings() {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [label, setLabel] = useState("");
  const [origin, setOrigin] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/vault", { cache: "no-store" });
      const data = await res.json();
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch {
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function addEntry(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label,
          username,
          password,
          bound_origin: origin,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsg(`已存入安全盒，条目 id：${String(data.entry_id ?? "").slice(0, 8)}…`);
        setPassword("");
        setUsername("");
        await load();
      } else {
        setMsg(`存入失败：${data.error ?? res.status}`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke", entry_id: id }),
      });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed bottom-4 left-4 z-50">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="outline" size="sm">
            安全盒设置
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-[380px] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>安全盒</SheetTitle>
            <SheetDescription>
              在这里写入的凭证直达安全盒，agent 只能“用”不能“读”。
              对话里让它查某站点的订单，它会经安全盒完成登录，
              并在回复里给你一个回执哈希，可拿去审计账对账。
            </SheetDescription>
          </SheetHeader>

          <div className="mt-6 space-y-3">
            <div className="text-sm font-medium">已有条目</div>
            {entries.length === 0 && (
              <div className="text-muted-foreground text-sm">暂无条目</div>
            )}
            {entries.map((en) => (
              <div
                key={en.id}
                className="flex items-center justify-between rounded-md border p-2 text-sm"
              >
                <div>
                  <div className="font-medium">{en.label}</div>
                  <div className="text-muted-foreground text-xs">
                    {en.username_hint} · {en.bound_origin} · {en.status}
                  </div>
                </div>
                {en.status === "active" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void revoke(en.id)}
                  >
                    撤销
                  </Button>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={addEntry} className="mt-8 space-y-4">
            <div className="text-sm font-medium">新增一条</div>
            <div className="space-y-2">
              <Label htmlFor="v-label">站点标签</Label>
              <Input
                id="v-label"
                placeholder="如 costco.com"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="v-origin">绑定 Origin（精确匹配）</Label>
              <Input
                id="v-origin"
                placeholder="如 https://www.costco.com"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="v-user">用户名</Label>
              <Input
                id="v-user"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="v-pass">密码</Label>
              <PasswordInput
                id="v-pass"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <Button type="submit" disabled={busy} className="w-full">
              存入安全盒
            </Button>
            {msg && <div className="text-sm">{msg}</div>}
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
