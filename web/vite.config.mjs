import {defineConfig} from 'vite';
import {execFileSync} from 'node:child_process';

// Identify the checked-out source for CI builds without exposing environment values.
export default defineConfig(({command})=>{
  let revision='unmarked';
  if(command==='build'&&process.env.GITHUB_ACTIONS==='true'){
    const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',timeout:5000}).trim();
    if(!/^[0-9a-f]{40}$/.test(head)||head!==process.env.GITHUB_SHA)throw new Error('CI source revision does not match checkout');
    revision=head;
  }
  return {define:{__TRADEGO_SOURCE_REVISION__:JSON.stringify(revision)}};
});
