import { getDb } from '@/server/db';
import { createGroup } from '@/server/groups';
import { cookieNames, handle, json, obj, readJson, setAuthCookie, str } from '@/server/http';

/** Create a group. The creator's browser keeps the admin code as a cookie; it's also returned once to write down. */
export async function POST(req: Request) {
  return handle(async () => {
    const { name } = await readJson(req, v => ({ name: str(obj(v), 'name', 60) }));
    const g = await createGroup(await getDb(), name);
    const res = json({ groupId: g.groupId, groupCode: g.groupCode, adminCode: g.adminCode, name: name.trim() }, { status: 201 });
    return setAuthCookie(res, cookieNames.admin(g.groupId), g.adminCode);
  });
}
