import { withDefaults } from "./study.mjs";

export function script(url, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise((resolve, reject) => {
    const element = document.createElement("script");
    element.src = url;
    element.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error("组件加载失败"));
    element.onerror = () => { element.remove(); reject(new Error("组件加载失败，请检查网络后重试")); };
    document.head.append(element);
  });
}

const config = window.DUOBAO_CONFIG;
export const configured = Boolean(config?.supabaseUrl && config?.supabasePublishableKey);
let clientPromise;

export async function client() {
  if (!clientPromise) {
    clientPromise = script("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.90.1/dist/umd/supabase.js", "supabase")
      .then(sdk => sdk.createClient(config.supabaseUrl, config.supabasePublishableKey))
      .catch(error => { clientPromise = undefined; throw error; });
  }
  return clientPromise;
}

function checked(response) {
  if (response.error) throw response.error;
  return response.data;
}

export function demoStore(initial) {
  let items = initial.map(withDefaults);
  const photos = new Map();
  return {
    list: async () => items,
    save: async (item, previous) => {
      if (previous && !items.some(row => row.id === previous.id && row.revision === previous.revision)) {
        throw new Error("这道题已更新，请刷新后重试");
      }
      const saved = withDefaults({ ...item, revision: previous ? previous.revision + 1 : 0 });
      items = [...items.filter(row => row.id !== saved.id), saved];
      return saved;
    },
    remove: async item => { items = items.filter(row => row.id !== item.id); },
    upload: async (id, file) => {
      const path = id + "/" + crypto.randomUUID();
      photos.set(path, file);
      return path;
    },
    photo: async path => photos.get(path),
    removePhoto: async path => { photos.delete(path); }
  };
}

export function cloudStore(db, userId) {
  const table = () => db.from("cards");
  const bucket = () => db.storage.from("question-photos");
  return {
    initialize: async items => checked(await db.rpc("initialize_notebook", { examples: items })),
    list: async () => {
      const rows = [];
      const size = 500;
      for (let offset = 0; ; offset += size) {
        const batch = checked(await table().select("*").eq("owner", userId).order("id").range(offset, offset + size - 1));
        rows.push(...batch);
        if (batch.length < size) return rows;
      }
    },
    save: async (item, previous) => {
      const query = previous
        ? table().update({ ...item, revision: previous.revision + 1 }).eq("id", previous.id)
          .eq("owner", userId).eq("revision", previous.revision)
        : table().insert({ ...item, owner: userId });
      const row = checked(await query.select().maybeSingle());
      if (!row) throw new Error("这道题已在另一台设备上更新，请返回后重试");
      return row;
    },
    remove: async item => {
      const row = checked(await table().delete().eq("id", item.id).eq("owner", userId)
        .eq("revision", item.revision).select("id").maybeSingle());
      if (!row) throw new Error("这道题已在另一台设备上更新，请返回后重试");
    },
    upload: async (id, file) => {
      const path = userId + "/" + id + "/" + crypto.randomUUID() + ".jpg";
      checked(await bucket().upload(path, file, { contentType: "image/jpeg" }));
      return path;
    },
    photo: async path => checked(await bucket().download(path)),
    removePhoto: async path => { checked(await bucket().remove([path])); }
  };
}
