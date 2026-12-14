const owner=location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
const project=location.pathname.split('/')[1];
if(owner&&/^[\w.-]+$/.test(project)){
  const link=document.getElementById('release');
  link.href='https://github.com/'+owner+'/'+project+'/releases';
  link.hidden=false;
}
