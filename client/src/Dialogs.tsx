import {createContext,useContext,useRef,useState,useEffect} from 'react';
import type {ReactNode} from 'react';
type Confirm=(message:string,title?:string,action?:string)=>Promise<boolean>;
const Context=createContext<Confirm>(async()=>false);
export const useConfirm=()=>useContext(Context);
export function Modal({title,children,onClose,wide=false}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=ref.current;el?.showModal();return()=>{el?.close()}},[]);
 return <dialog ref={ref} className={'ui-modal'+(wide?' ui-drawer':'')} aria-label={title} onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===ref.current)onClose()}}><div className="modal-body"><header><h2>{title}</h2><button type="button" className="secondary modal-x" aria-label="Close dialog" onClick={onClose}>×</button></header>{children}</div></dialog>
}
export function DialogProvider({children}:{children:ReactNode}){
 const [request,setRequest]=useState<{message:string;title:string;action:string;resolve:(v:boolean)=>void}|null>(null);
 const confirm:Confirm=(message,title='Please confirm',action='Confirm')=>new Promise(resolve=>setRequest({message,title,action,resolve}));
 function end(value:boolean){request?.resolve(value);setRequest(null)}
 return <Context.Provider value={confirm}>{children}{request&&<Modal title={request.title} onClose={()=>end(false)}><p>{request.message}</p><div className="actions modal-actions"><button autoFocus className="secondary" onClick={()=>end(false)}>Cancel</button><button onClick={()=>end(true)}>{request.action}</button></div></Modal>}</Context.Provider>
}
export function Feedback({message,error=false}:{message:string;error?:boolean}){
 const [visible,setVisible]=useState(true);
 useEffect(()=>{setVisible(true);if(!error){const t=setTimeout(()=>setVisible(false),6500);return()=>clearTimeout(t)}},[message,error]);
 return visible&&message?<div className={'ui-toast '+(error?'toast-error':'toast-success')} role={error?'alert':'status'}><span aria-hidden="true">{error?'!':'✓'}</span><div><strong>{error?'Something needs attention':'Success'}</strong><p>{message}</p></div><button aria-label="Dismiss notification" className="secondary" onClick={()=>setVisible(false)}>×</button></div>:null
}
