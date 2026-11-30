export async function profileRoute(request, env, user, leagueId) {
  const db=env.PODIUM_DB;
  const url=new URL(request.url);
  const avatarRequest=url.pathname.endsWith("/avatar");
  const avatarHref=(id)=>"/api/profile/avatar?member="+encodeURIComponent(id);
  const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
  if (request.method==="GET" && avatarRequest) {
    const id=url.searchParams.get("member") ?? user.id;
    const profile=await db.prepare(`SELECT p.avatar_url FROM profiles p JOIN league_members m
      ON m.user_id=p.id WHERE m.league_id=? AND p.id=?`).bind(leagueId,id).first();
    if (!profile?.avatar_url?.startsWith("r2/"+id+"/") || !env.PODIUM_AVATARS) return json({error:"Photo not found."},404);
    const image=await env.PODIUM_AVATARS.get(profile.avatar_url);
    if (!image) return json({error:"Photo not found."},404);
    return new Response(image.body,{headers:{"Content-Type":image.httpMetadata?.contentType ?? 'application/octet-stream',
      "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  }
  const profile=await db.prepare("SELECT display_name,avatar_url FROM profiles WHERE id=?").bind(user.id).first();
  if (!profile) return json({error:"Profile not found."},404);
  if (request.method==="GET") return json({name:profile.display_name,email:user.email,
    avatar:profile.avatar_url?.startsWith("r2/") ? avatarHref(user.id)+"&v="+encodeURIComponent(profile.avatar_url.split('/').at(-1)) : ""});
  if (request.method!=="POST" || avatarRequest) return json({error:"Method not allowed."},405);

  const limit=4_000_000;
  const length=Number(request.headers.get("Content-Length"));
  if (!Number.isSafeInteger(length) || length<=0 || length>limit+8192)
    return json({error:"Choose a photo under 4 MB."},413);
  const form=await request.formData();
  const name=String(form.get("name") ?? "").trim();
  if (name.length<2 || name.length>40) return json({error:"Enter a display name of 2 to 40 characters."},400);
  const photo=form.get("photo");
  let key=profile.avatar_url;
  if (photo instanceof File) {
    if (photo.size<12 || photo.size>limit) return json({error:"Choose a photo under 4 MB."},413);
    const magic=new Uint8Array(await photo.slice(0,12).arrayBuffer());
    const at=(start,bytes)=>bytes.every((b,i)=>magic[start+i]===b);
    const mime=at(0,[137,80,78,71,13,10,26,10])?"image/png":
      at(0,[255,216,255])?"image/jpeg":
      at(0,[82,73,70,70])&&at(8,[87,69,66,80])?"image/webp":null;
    if (!mime) return json({error:"Choose a PNG, JPEG, or WebP photo."},400);
    if (!env.PODIUM_AVATARS) return json({error:"Photo storage is unavailable."},503);
    key="r2/"+user.id+"/"+crypto.randomUUID();
    await env.PODIUM_AVATARS.put(key,photo.stream(),{httpMetadata:{contentType:mime}});
  }
  try {
    const result=await db.prepare("UPDATE profiles SET display_name=?,avatar_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND avatar_url IS ?")
      .bind(name,key,user.id,profile.avatar_url).run();
    if (!result.meta.changes) {
      if (key!==profile.avatar_url) await env.PODIUM_AVATARS.delete(key).catch(()=>{});
      return json({error:"Your profile changed. Reload it and try again."},409);
    }
  } catch(error) {
    if (key!==profile.avatar_url) await env.PODIUM_AVATARS.delete(key).catch(()=>{});
    throw error;
  }
  if (key!==profile.avatar_url && profile.avatar_url?.startsWith("r2/"+user.id+"/"))
    await env.PODIUM_AVATARS.delete(profile.avatar_url).catch(()=>{});
  return json({avatarPath:key,avatarUrl:key?.startsWith("r2/")?avatarHref(user.id)+"&v="+encodeURIComponent(key.split("/").at(-1)):""});
}
