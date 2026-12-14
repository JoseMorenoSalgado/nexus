import {randomUUID} from "node:crypto";
import {dirname} from "node:path";
import {mkdir,rename,unlink,writeFile} from "node:fs/promises";
import {NextRequest,NextResponse} from "next/server";
import sharp from "sharp";
import {RequestPayloadError} from "@/lib/limited-json";
import {readBase64Upload} from "@/lib/property-upload";
import {SITE_IMAGE_PREPARED_BYTES} from "@/lib/site-image-limit";
import {requireAdmin} from "@/lib/auth";
import {validMutationOrigin} from "@/lib/admin-property-request";
import {isSiteAssetKind,SITE_ASSET_MAX_BYTES,siteAssetPath,readSiteAsset} from "@/lib/site-assets";

export const runtime="nodejs";
const handlerHeaders={"Cache-Control":"no-store","X-Nexus-Media-Handler":"v2"};
function error(message:string,status:number){return NextResponse.json({error:message},{status,headers:handlerHeaders});}
const supportedImages=["image/jpeg","image/png","image/webp"];
/** Read binary uploads with an explicit byte limit even when a reverse proxy sends
 * chunked requests without Content-Length. Do not buffer unlimited untrusted data.
 */
async function readImageBytes(req:NextRequest,limit:number):Promise<Buffer|null>{
 if(!req.body)return null;
 const reader=req.body.getReader();
 const chunks:Buffer[]=[];let total=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   if(!value)continue;
   total+=value.byteLength;
   if(total>limit){await reader.cancel();return null;}
   chunks.push(Buffer.from(value));
  }
 }catch{return null;}
 return Buffer.concat(chunks,total);
}
export async function GET(_req:NextRequest,{params}:{params:Promise<{kind:string}>}){
 const admin=await requireAdmin();
 if(!admin.roles.some(r=>r==="admin"||r==="editor"))return error("Sin permisos.",403);
 const {kind}=await params;
 if(!isSiteAssetKind(kind))return error("Imagen inválida.",404);
 const bytes=await readSiteAsset(admin.tenantId,kind);
 if(!bytes)return new NextResponse(null,{status:404,headers:{"Cache-Control":"no-store"}});
 return new NextResponse(new Uint8Array(bytes),{headers:{"Content-Type":"image/webp","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
/** The editor uses POST JSON. Keep binary and multipart for older clients. */
async function storeSiteImage(req:NextRequest,{params}:{params:Promise<{kind:string}>}){
 const admin=await requireAdmin();
 if(!admin.roles.some(r=>["admin","editor"].includes(r)))return error("No autorizado.",403);
 if(!validMutationOrigin(req,"/admin/personalizar"))return error("Origen no autorizado.",403);
 const {kind}=await params;
 if(!isSiteAssetKind(kind))return error("Tipo de imagen inválido.",404);
 const lengthHeader=req.headers.get("content-length");
 if(lengthHeader!==null){
  const length=Number(lengthHeader);
  if(!/^\d+$/.test(lengthHeader)||!Number.isSafeInteger(length)||length>SITE_ASSET_MAX_BYTES+1024*1024)return error("Imagen demasiado grande (máximo 8 MB).",413);
 }
 const mime=(req.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
 let data:Buffer;
 if(mime==="application/json"&&req.method==="POST"){
  try{data=await readBase64Upload(req,SITE_IMAGE_PREPARED_BYTES);}
  catch(cause){
   if(cause instanceof RequestPayloadError)return error(cause.message,cause.status);
   throw cause;
  }
  // Base64 padding can represent several decoded lengths at the same wire size.
  if(data.byteLength>SITE_IMAGE_PREPARED_BYTES)return error("La imagen optimizada supera el límite permitido.",413);
 }else if(supportedImages.includes(mime)){
  const bytes=await readImageBytes(req,SITE_ASSET_MAX_BYTES);
  if(!bytes)return error("No se pudo leer la imagen o supera los 8 MB.",413);
  data=bytes;
 }else if(mime==="multipart/form-data"){
  let image:FormDataEntryValue|null;
  try{image=(await req.formData()).get("image");}
  catch{return error("El servidor no pudo interpretar el formulario de imagen.",400);}
  if(!(image instanceof File))return error("El formulario no contiene una imagen.",400);
  if(!supportedImages.includes(image.type))return error("Solo se admiten JPG, PNG y WebP.",415);
  if(image.size>SITE_ASSET_MAX_BYTES)return error("La imagen debe pesar menos de 8 MB.",413);
  data=Buffer.from(await image.arrayBuffer());
 }else{return error("Formato de carga no admitido. Usa JPG, PNG o WebP.",415);}
 if(data.byteLength<100)return error("El archivo es demasiado pequeño para ser una fotografía válida.",400);
 let output:Buffer;
 try{
  const pipeline=sharp(data,{limitInputPixels:40_000_000,failOn:"error"});
  const metadata=await pipeline.metadata();
  if(!["jpeg","png","webp"].includes(metadata.format||""))return error("Contenido de imagen no válido.",415);
  // Keep a detailed master: hero up to 2560px; logos stay sharp with lossless WebP.
  // Sharp strips EXIF/metadata after auto-rotation to avoid personal data exposure.
  const pixels=pipeline.rotate().resize({
   width:kind==="logo"?960:2560,height:kind==="logo"?960:1600,
   fit:"inside",withoutEnlargement:true,kernel:"lanczos3"
  });
  output=await pixels.webp(kind==="logo"
   ?{lossless:true,effort:6}
   :{quality:94,effort:6,smartSubsample:true}).toBuffer();
 }catch{return error("Imagen dañada o dimensiones demasiado grandes.",422);}
 const target=siteAssetPath(admin.tenantId,kind),temp=target+"."+randomUUID()+".tmp";
 try{
  await mkdir(dirname(target),{recursive:true,mode:0o700});
  await writeFile(temp,output,{flag:"wx",mode:0o600});
  await rename(temp,target);
  return NextResponse.json({ok:true},{headers:handlerHeaders});
 }catch(e){
  console.error("[site-media] upload",e instanceof Error?e.name:"unknown");
  return error("No fue posible guardar la imagen. Revisa el volumen persistente.",500);
 }finally{try{await unlink(temp);}catch{}}
}
export async function POST(req:NextRequest,context:{params:Promise<{kind:string}>}){return storeSiteImage(req,context);}
export async function PUT(req:NextRequest,context:{params:Promise<{kind:string}>}){return storeSiteImage(req,context);}
export async function DELETE(req:NextRequest,{params}:{params:Promise<{kind:string}>}){
 const admin=await requireAdmin();
 if(!admin.roles.some(r=>["admin","editor"].includes(r)))return error("No autorizado.",403);
 if(!validMutationOrigin(req,"/admin/personalizar"))return error("Origen no autorizado.",403);
 const {kind}=await params;
 if(!isSiteAssetKind(kind))return error("Imagen no encontrada.",404);
 try{
  await unlink(siteAssetPath(admin.tenantId,kind));
  return NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});
 }catch(e){
  if(e&&typeof e==="object"&&"code" in e&&e.code==="ENOENT")return error("No hay imagen que eliminar.",404);
  return error("No se pudo eliminar la imagen.",500);
 }
}
