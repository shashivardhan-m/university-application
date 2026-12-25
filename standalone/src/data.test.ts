import {describe,it,expect} from "vitest";
import {validateWorkspace} from "./data";
const base=()=>({applications:[],tasks:[],expenses:[],scholarships:[],documents:[],notes:[],profile:{}});
describe("workspace validation",()=>{
 it("accepts a new workspace",()=>expect(validateWorkspace(base())).toEqual(base()));
 it("rejects missing or malformed records",()=>{expect(()=>validateWorkspace({})).toThrow();expect(()=>validateWorkspace({...base(),tasks:[{"id":"x","title":5}]})).toThrow()});
 it("rejects duplicate ids",()=>expect(()=>validateWorkspace({...base(),tasks:[{id:"1",title:"a"},{id:"1",title:"b"}]})).toThrow());
 it("strips stale file references from imports",()=>expect(validateWorkspace({...base(),documents:[{id:"x",title:"SOP",fileId:"old",fileName:"old.pdf"}]},true).documents).toEqual([{id:"x",title:"SOP"}]));
});

 it('rejects whitespace-only record titles',()=>expect(()=>validateWorkspace({...base(),tasks:[{id:'1',title:'   '}]})).toThrow());
 it('removes file metadata from non-document records',()=>expect(validateWorkspace({...base(),tasks:[{id:'1',title:'task',fileId:'old'}]}).tasks).toEqual([{id:'1',title:'task'}]));
