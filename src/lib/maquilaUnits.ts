// Display units only: a catalog pack remains a pack, never an individual bottle.
export function maquilaUnit(product?: string | null, count: number = 1): string {
 const name=(product||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
 const plural=Number(count)!==1;
 if(/\bhielo\b|ecohielo/.test(name))return plural?'bolsas':'bolsa';
 if(/\bagua\b/.test(name)){
  const size=name.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|litros?)\b/);
  const liters=size?Number(size[1].replace(',','.'))/(size[2]==='ml'?1000:1):null;
  if(liters===20)return plural?'bidones':'bidón';
  if(liters!==null&&liters<=10){
   const pack=name.match(/\bx\s*(\d+)\b/);
   if(/\bpqte\b|\bpack\b|\bpaquete\b/.test(name)&&pack)return (plural?'paquetes':'paquete')+' de '+pack[1]+' botellas';
   return plural?'botellas':'botella';
  }
 }
 return plural?'unidades':'unidad';
}
