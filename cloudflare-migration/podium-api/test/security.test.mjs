import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";

test("application endpoints fail closed when Supabase credentials are missing",async()=>{
  let dbCalls=0;
  const env={PODIUM_DB:{prepare(){dbCalls++;throw new Error("unexpected database access")}}};
  const response=await worker.fetch(new Request("https://podium-api-staging.test/v1/leagues"),env);
  assert.equal(response.status,401);
  assert.deepEqual(await response.json(),{error:"unauthorized"});
  assert.equal(dbCalls,0);
});

test("invalid Supabase bearer tokens never reach application queries",async()=>{
  const original=globalThis.fetch;
  let dbCalls=0,authCalls=0;
  globalThis.fetch=async()=>{authCalls++;return new Response("{}",{status:401})};
  try {
    const env={PODIUM_DB:{prepare(){dbCalls++;throw new Error("unexpected database access")}},SUPABASE_URL:"https://supabase.example",SUPABASE_PUBLISHABLE_KEY:"public-test-key"};
    const request=new Request("https://podium-api-staging.test/v1/leagues",{headers:{authorization:"Bearer invalid-token"}});
    const response=await worker.fetch(request,env);
    assert.equal(response.status,401);
    assert.equal(authCalls,1);
    assert.equal(dbCalls,0);
  } finally { globalThis.fetch=original; }
});

test("verified Supabase identities retain their UUID when reading their profile",async()=>{
  const original=globalThis.fetch;
  const user={id:"0bbf847e-8d9c-4f31-9a62-54c6d4ae80c2",email:"member@example.test",user_metadata:{display_name:"Member"}};
  globalThis.fetch=async(url,options)=>{
    assert.match(String(url),/\/auth\/v1\/user$/);
    assert.equal(options.headers.authorization,"Bearer valid-test-token");
    return new Response(JSON.stringify(user),{status:200,headers:{"content-type":"application/json"}});
  };
  const db={prepare(sql){
    return {bind(){return this;},async run(){return {success:true};},async first(){
      assert.match(sql,/FROM profiles WHERE id=\?/);
      return {id:user.id,display_name:"Member",avatar_url:null,updated_at:"2026-11-08T00:00:00Z"};
    }};
  }};
  try {
    const response=await worker.fetch(new Request("https://podium-api-staging.test/v1/me",{headers:{authorization:"Bearer valid-test-token"}}),{PODIUM_DB:db,SUPABASE_URL:"https://supabase.example",SUPABASE_PUBLISHABLE_KEY:"public-test-key"});
    assert.equal(response.status,200);
    assert.equal((await response.json()).user.id,user.id);
  } finally { globalThis.fetch=original; }
});

test("a nonmember cannot access another league's application data",async()=>{
  const original=globalThis.fetch;
  let leagueQueries=0;
  globalThis.fetch=async()=>new Response(JSON.stringify({id:"member-id",email:"member@example.test"}),{status:200});
  const db={prepare(sql){
    return {bind(){return this;},async run(){return {success:true};},async first(){
      if(sql.includes("SELECT role FROM league_members")){leagueQueries++;return null;}
      throw new Error("unexpected database query");
    }};
  }};
  try {
    const response=await worker.fetch(new Request("https://podium-api-staging.test/v1/leagues/private-league/contest?slate=secret-slate",{headers:{authorization:"Bearer valid-test-token"}}),{PODIUM_DB:db,SUPABASE_URL:"https://supabase.example",SUPABASE_PUBLISHABLE_KEY:"public-test-key"});
    assert.equal(response.status,403);
    assert.equal(leagueQueries,1);
  } finally { globalThis.fetch=original; }
});
