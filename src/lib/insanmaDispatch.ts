export const WATER_DRIVER = { id:'d5e5f622-ad57-4143-8fa0-e6e885028d07', name:'Jose Vidal', plate:'AVT-856' };
export const ICE_DRIVER = { id:'3b50bf22-4033-4066-9819-40bc740c9795', name:'Henry Palomino', plate:'CNL-773' };
const water = new Set(['e27d3036-9622-4f6a-a634-b457d3a4a46e','e76d995c-66eb-4eba-a5a9-43006e071563','d8afe25d-77e6-4efb-92dd-0c059c35704c','7050cb92-b77f-47b8-806f-705d6d6cb461','c5bf3e3b-949b-4ad3-8d24-3e4423ded0e0']);
const ice = new Set(['0dc66d2c-3650-458e-80d7-e9033920b5eb','769b5adc-e29b-4f42-9edb-405b7fcec1d8','1cf75c93-a263-46c1-82c2-2e7f5c213ecb']);
type Product = {id:string;category?:string|null};
export function getInsanmaDispatch(products:Product[]) {
  const kinds=products.map(p=>p.category?.trim().toLowerCase()==='agua'||water.has(p.id)?'agua':p.category?.trim().toLowerCase()==='hielo'||ice.has(p.id)?'hielo':'otro');
  if(kinds.includes('hielo'))return ICE_DRIVER;
  if(kinds.length&&kinds.every(k=>k==='agua'))return WATER_DRIVER;
  return null;
}
export function dispatchName(driver:{id:string;name:string}) {
  const plate=[WATER_DRIVER,ICE_DRIVER].find(d=>d.id===driver.id)?.plate;
  return plate?driver.name+' ('+plate+')':driver.name;
}
