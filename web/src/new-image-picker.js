import {stages,validateImage} from './images.js';
const pageSize=12;
export const newImageFields=()=>`<section class="editor-section" id="new-trade-images"><h3>交易截图（选填）</h3>
 <p class="muted">不限张数，可分批添加；JPG、PNG、WebP，单张最多 5 MiB。保存交易后自动同步，未成功的截图保留在本机等待重试。</p>
 <div class="fields new-image-fields"><label>截图分类<select data-new-stage>${Object.entries(stages).map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')}</select></label>
 <label class="new-image-file">选择截图<input type="file" data-new-files accept="image/jpeg,image/png,image/webp" multiple></label></div>
 <p data-new-status role="status" aria-live="polite"></p><div class="new-image-empty muted" data-new-empty>尚未选择截图，可在保存前预览和分类。</div><div class="image-grid" data-new-grid></div>
 <div class="image-controls"><button type="button" data-new-prev>上一页</button><span data-new-count></span><button type="button" data-new-next>下一页</button></div></section>`;
export function bindNewImages(root){
 const items=[];let page=0;let locked=false;const urls=[];
 const input=root.querySelector('[data-new-files]'),stage=root.querySelector('[data-new-stage]'),grid=root.querySelector('[data-new-grid]');
 const status=root.querySelector('[data-new-status]'),prev=root.querySelector('[data-new-prev]'),next=root.querySelector('[data-new-next]');
 const release=()=>{for(const url of urls.splice(0))URL.revokeObjectURL(url);};
 const render=()=>{
  release();grid.replaceChildren();
  root.querySelector('[data-new-empty]').hidden=items.length>0;
  const pages=Math.max(1,Math.ceil(items.length/pageSize));page=Math.min(page,pages-1);
  prev.disabled=locked||page===0;next.disabled=locked||page>=pages-1;
  input.disabled=stage.disabled=locked;
  root.querySelector('[data-new-count]').textContent=items.length+' 张 · '+(page+1)+'/'+pages;
  for(const item of items.slice(page*pageSize,(page+1)*pageSize)){
   const figure=document.createElement('figure'),img=document.createElement('img'),caption=document.createElement('figcaption');
   const url=URL.createObjectURL(item.file);urls.push(url);img.src=url;img.alt=item.file.name;img.loading='lazy';
   const name=document.createElement('div');name.textContent=item.file.name;
   const select=document.createElement('select');select.setAttribute('aria-label','截图分类 '+item.file.name);select.disabled=locked;
   for(const [value,label] of Object.entries(stages)){const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);}
   select.value=item.stage;select.onchange=()=>{item.stage=select.value;};
   const remove=document.createElement('button');remove.type='button';remove.textContent='移除';remove.disabled=locked;remove.onclick=()=>{items.splice(items.indexOf(item),1);render();};
   caption.append(name,select,remove);figure.append(img,caption);grid.append(figure);
  }
 };
 input.onchange=()=>{
  if(locked)return;
  const rejected=[];
  for(const file of input.files){try{validateImage(file);items.push({id:crypto.randomUUID(),stage:stage.value,file});}catch(error){rejected.push(file.name+'：'+error.message);}}
  input.value='';status.textContent=rejected.join('；');status.classList.toggle('error',!!rejected.length);
  page=Math.max(0,Math.ceil(items.length/pageSize)-1);render();
 };
 prev.onclick=()=>{page--;render();};next.onclick=()=>{page++;render();};render();
 return {items:()=>items.map(i=>({...i})),lock:value=>{locked=value;render();},dispose:()=>{release();items.length=0;}};
}
