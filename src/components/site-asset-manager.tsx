"use client";
import {useRef,useState} from "react";
import {useRouter} from "next/navigation";
import {ImagePlus,Trash2,ImageIcon} from "lucide-react";
import {readAdminJson} from "@/lib/admin-json-response";
import {prepareSiteImage} from "@/lib/site-image-upload-client";
type Kind="hero"|"logo"|"about-photo"|"hero-propiedades"|"hero-nosotros"|"hero-servicios"|"hero-contacto"|"hero-asesoria-empresarial";
export function SiteAssetManager({kind,exists,canEdit}:{kind:Kind;exists:boolean;canEdit:boolean}){
 const router=useRouter(),ref=useRef<HTMLInputElement>(null);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const url="/api/admin/site-media/"+kind;
 async function upload(file?:File){
  if(!file||busy)return;
  setError("");setNotice("");
  if(file.size<100||file.size>8*1024*1024||!["image/jpeg","image/png","image/webp"].includes(file.type)){
   setError("Selecciona una imagen JPG, PNG o WebP de hasta 8 MB.");return;
  }
  setBusy(true);
  try{
   const prepared=await prepareSiteImage(file,kind);
   // Binary uploads avoid multipart parsing and some intermediary form-body filters.
   // If the hosting proxy rejects PUT before the Nexus handler sees it, retry POST
   // with the same binary content; neither attempt alters the visitor's own file.
   const send=(method:"PUT"|"POST")=>fetch(url,{
    method,body:prepared,headers:{"Content-Type":prepared.type},
    credentials:"same-origin",cache:"no-store"
   });
   let response=await send("PUT");
   const handled=response.headers.get("x-nexus-media-handler")==="v2";
   if(!handled&&[400,405,501].includes(response.status)){
    response=await send("POST");
   }
   try{await readAdminJson(response,"No se pudo cargar la imagen.");}
   catch(cause){
    if(response.status===413)throw new Error("El servidor rechazó el tamaño del archivo (HTTP 413), incluso después de optimizarlo. Revisa el límite de carga de Enhance.");
    if(response.status===400&&response.headers.get("x-nexus-media-handler")!=="v2"&&!/(?:\\/json|\\+json)(?:;|$)/i.test(response.headers.get("content-type")||""))
     throw new Error("El servidor o su protección de solicitudes rechazó la carga (HTTP 400) antes de responder como Nexus. Solicita revisar el registro de Enhance para /api/admin/site-media/"+kind+".");
    throw cause;
   }
   setNotice("Imagen actualizada correctamente.");router.refresh();
  }catch(e){setError(e instanceof Error?e.message:"Fallo de conexión.");}
  finally{setBusy(false);if(ref.current)ref.current.value="";}
 }
 async function remove(){
  if(busy||!window.confirm("¿Restablecer la imagen predeterminada?"))return;
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch(url,{method:"DELETE",credentials:"same-origin",cache:"no-store"});
   await readAdminJson(r,"No se pudo eliminar la imagen.");
   setNotice("Imagen predeterminada restaurada.");router.refresh();
  }catch(e){setError(e instanceof Error?e.message:"Fallo de conexión.");}
  finally{setBusy(false);}
 }
 return <div className="site-image-manager">
  <div className={"site-image-preview "+(kind==="logo"?"site-preview-logo":"site-preview-hero")}>
   {exists?<img src={"/api/admin/site-media/"+kind} alt={kind==="logo"?"Logo corporativo":kind==="about-photo"?"Imagen de Nosotros":"Banner de la página"}/>:kind==="logo"?<span className="site-empty-logo"><ImageIcon size={22} aria-hidden="true"/> Agrega el logotipo de tu organización</span>:<span>Se conservará la imagen o el diseño predeterminado hasta que subas una fotografía.</span>}
  </div>
  <div className="site-image-actions">
   {canEdit&&<label className="property-upload-button"><ImagePlus size={17}/>{busy?"Procesando...":exists?"Reemplazar imagen":"Subir imagen"}
    <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>void upload(e.target.files?.[0])}/>
   </label>}
   {canEdit&&exists&&<button className="btn wizard-back" disabled={busy} type="button" onClick={()=>void remove()}><Trash2 size={16}/> Restablecer</button>}
  </div>
  {error&&<p role="alert" className="admin-error">{error}</p>}
  {notice&&<p role="status" className="property-success">{notice}</p>}
  <p className="property-help">Las imágenes grandes se optimizan en tu dispositivo antes del envío para evitar rechazos del servidor. Se mantiene el original en tu equipo.</p>
  <p className="property-help">{kind==="logo"?"Recomendado: logo PNG con fondo transparente.":"Recomendado: foto horizontal de 1920 × 1080 px."} Máximo 8 MB. WebP de alta calidad: banner hasta 2560 px y logotipo sin pérdida de detalle. Se eliminan metadatos.</p>
 </div>;
}
