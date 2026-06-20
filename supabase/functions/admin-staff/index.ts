// POS-KITA admin-staff
// CRUD akun staff (butuh service role untuk auth.users), hanya boleh dipanggil
// admin. Mode bootstrap: jika belum ada admin sama sekali, pemanggilan pertama
// boleh membuat akun admin tanpa login (setup awal).
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const EMAIL_DOMAIN = "pos.local";
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const PIN_RE = /^\d{6}$/;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

async function callerIsAdmin(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return false;
  const { data: profile } = await supabase
    .from("profiles").select("role, is_active").eq("id", data.user.id).single();
  return profile?.role === "admin" && profile?.is_active === true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Gunakan POST" }, 405);
  }

  let body: {
    action?: string;
    user_id?: string;
    username?: string;
    display_name?: string;
    pin?: string;
    role?: string;
    is_active?: boolean;
    branch_id?: string | null;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Body harus JSON" }, 400);
  }

  const { count: adminCount } = await supabase
    .from("profiles").select("id", { count: "exact", head: true })
    .eq("role", "admin");
  const bootstrap = (adminCount ?? 0) === 0 && body.action === "create" && body.role === "admin";

  if (!bootstrap && !(await callerIsAdmin(req))) {
    return json({ error: "Hanya admin" }, 403);
  }

  switch (body.action) {
    case "create": {
      const username = (body.username ?? "").trim().toLowerCase();
      const displayName = (body.display_name ?? "").trim() || username;
      const role = body.role === "admin" ? "admin" : "staff";
      if (!USERNAME_RE.test(username)) {
        return json({ error: "Username: 3-20 karakter, huruf kecil/angka/underscore" }, 400);
      }
      if (!PIN_RE.test(body.pin ?? "")) {
        return json({ error: "PIN harus 6 digit angka" }, 400);
      }

      const { data: created, error } = await supabase.auth.admin.createUser({
        email: `${username}@${EMAIL_DOMAIN}`,
        password: body.pin,
        email_confirm: true,
      });
      if (error) return json({ error: error.message }, 400);

      // Cabang: staff wajib punya cabang (default 'utama'); admin boleh null (super-admin)
      let branchId: string | null = typeof body.branch_id === "string" ? body.branch_id : null;
      if (role === "staff" && !branchId) {
        const { data: b } = await supabase.from("branches").select("id").eq("code", "utama").maybeSingle();
        branchId = b?.id ?? null;
      }

      const { error: profileError } = await supabase.from("profiles").insert({
        id: created.user.id,
        username,
        display_name: displayName,
        role,
        branch_id: branchId,
      });
      if (profileError) {
        await supabase.auth.admin.deleteUser(created.user.id);
        return json({ error: profileError.message }, 400);
      }
      return json({ ok: true, user_id: created.user.id, username });
    }

    case "update": {
      if (!body.user_id) return json({ error: "user_id wajib" }, 400);
      const patch: Record<string, unknown> = {};
      if (body.display_name !== undefined) patch.display_name = body.display_name.trim();
      if (body.role !== undefined) patch.role = body.role === "admin" ? "admin" : "staff";
      if (body.is_active !== undefined) patch.is_active = body.is_active;
      if (body.branch_id !== undefined) patch.branch_id = body.branch_id;
      if (Object.keys(patch).length > 0) {
        const { error } = await supabase.from("profiles").update(patch).eq("id", body.user_id);
        if (error) return json({ error: error.message }, 400);
      }
      if (body.pin !== undefined) {
        if (!PIN_RE.test(body.pin)) return json({ error: "PIN harus 6 digit angka" }, 400);
        const { error } = await supabase.auth.admin.updateUserById(body.user_id, {
          password: body.pin,
        });
        if (error) return json({ error: error.message }, 400);
      }
      return json({ ok: true });
    }

    case "delete": {
      if (!body.user_id) return json({ error: "user_id wajib" }, 400);
      const { count } = await supabase
        .from("shifts").select("id", { count: "exact", head: true })
        .eq("staff_id", body.user_id);
      if ((count ?? 0) > 0) {
        return json({
          error: "Staff punya riwayat shift — nonaktifkan saja agar history tetap utuh",
        }, 400);
      }
      const { error } = await supabase.auth.admin.deleteUser(body.user_id);
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    default:
      return json({ error: "action harus create/update/delete" }, 400);
  }
});
