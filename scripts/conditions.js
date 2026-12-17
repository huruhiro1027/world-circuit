export const weatherNames={sun:'晴れ',cloud:'曇り',damp:'小雨',rain:'雨'};
export const weatherKeys=Object.keys(weatherNames);
export const conditionKeys=[...weatherKeys,'night','cloud-night','damp-night','rain-night'];

export function conditionKey(weather,time){
  if(!Object.hasOwn(weatherNames,weather))return '';
  return time==='night'?(weather==='sun'?'night':weather+'-night'):weather;
}
export function splitCondition(key){
  const night=key==='night'||key.endsWith('-night');
  return {weather:key==='night'?'sun':key.replace(/-night$/,''),time:night?'night':'day'};
}
export function conditionName(key){
  const {weather,time}=splitCondition(key);
  return weatherNames[weather]+' / '+(time==='night'?'夜':'昼');
}
