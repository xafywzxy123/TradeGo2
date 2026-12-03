import {validateImage} from './images.js';
const pageSize=12;
export const newImageFields=()=>`<section class="editor-section" id="new-trade-images"><h3>交易截图（选填）</h3>
 <label class="new-image-file">＋ 添加截图<input type="file" data-new-files accept="image/jpeg,image/png,image/webp" multiple></label>
 <p class="muted image-hint">可分批添加 JPG、PNG、WebP，每张最大 5 MiB。</p>
 <p data-new-status role="status"></p><div class="image-grid" data-new-grid></div>
 <div class="image-controls" data-new-controls hidden><button type="button" data-new-prev>上一页</button><span data-new-count></span><button type="button" data-new-next>下一页</button></div></section>`;
export function bindNewImages(root){
 const items=[];let page=0;let locked=false;const urls=[];
 const input=root.querySelector('[data-new-files]'),grid=root.querySelector('[data-new-grid]');
 const status=root.querySelector('[data-new-status]'),prev=root.querySelector('[data-new-prev]'),next=root.querySelector('[data-new-next]');
 const release=()=>{for(const url of urls.splice(0))URL.revokeObjectURL(url);};
 const render=()=>{
  release();grid.replaceChildren();
  const pages=Math.max(1,Math.ceil(items.length/pageSize));page=Math.min(page,pages-1);
  prev.disabled=locked||page===0;next.disabled=locked||page>=pages-1;
  input.disabled=locked;
  root.querySelector('[data-new-controls]').hidden=pages===1;
  root.querySelector('[data-new-count]').textContent=items.length+' 张 · '+(page+1)+'/'+pages;
  for(const item of items.slice(page*pageSize,(page+1)*pageSize)){
   const figure=document.createElement('figure'),img=document.createElement('img'),caption=document.createElement('figcaption');
   const url=URL.createObjectURL(item.file);urls.push(url);img.src=url;img.alt=item.file.name;img.loading='lazy';
   const name=document.createElement('div');name.textContent=item.file.name;
   const remove=document.createElement('button');remove.type='button';remove.textContent='移除';remove.disabled=locked;remove.onclick=()=>{items.splice(items.indexOf(item),1);render();};
   caption.append(name,remove);figure.append(img,caption);grid.append(figure);
  }
 };
 input.onchange=()=>{
  if(locked)return;
  const rejected=[];
  for(const file of input.files){try{validateImage(file);items.push({id:crypto.randomUUID(),stage:'other',file});}catch(error){rejected.push(file.name+'：'+error.message);}}
  input.value='';status.textContent=rejected.join('；');status.classList.toggle('error',!!rejected.length);
  page=Math.max(0,Math.ceil(items.length/pageSize)-1);render();
 };
 prev.onclick=()=>{page--;render();};next.onclick=()=>{page++;render();};render();
 return {items:()=>items.map(i=>({...i})),lock:value=>{locked=value;render();},dispose:()=>{release();items.length=0;}};
}
