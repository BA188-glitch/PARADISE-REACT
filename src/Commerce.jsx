import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import './Login.css'
import { Checkout, Sales } from './Sales'

export default function Commerce({ mode }) {
 return mode === 'checkout' ? <Checkout /> : <AccountCommerce mode={mode} />
}
function AccountCommerce({ mode }) {
 const [message,setMessage] = useState('')
 const [busy,setBusy] = useState(false)
 const [user,setUser] = useState(null)
 const [loaded,setLoaded] = useState(false)
 useEffect(() => {
  let alive=true
  supabase.auth.getUser().then(auth=>{
   if(!alive)return
   setUser(auth.data.user); setLoaded(true)
   if (auth.error && auth.error.name !== 'AuthSessionMissingError') setMessage('Não foi possível verificar sua sessão. Tente novamente.')
  }).catch(() => {if(alive){setLoaded(true);setMessage('Não foi possível conectar. Atualize a página para tentar novamente.')}})
  return () => {alive=false}
 },[mode])
 async function submit(e) {
  e.preventDefault();setBusy(true);setMessage('')
  const data=new FormData(e.currentTarget)
  try {
   if(mode==='signup') {
    const password=data.get('password')
    if(password !== data.get('confirm')) throw new Error('As senhas não coincidem.')
    const {error}=await supabase.auth.signUp({email:data.get('email'),password,options:{emailRedirectTo:`${location.origin}/login`}})
    if(error) throw new Error('Não foi possível cadastrar. Verifique os dados ou tente recuperar sua conta.')
    setMessage('Se o cadastro puder ser concluído, você receberá um e-mail de confirmação.')
   } else if(mode==='reset') {
    if(data.get('password') !== data.get('confirm')) throw new Error('As senhas não coincidem.')
    const {error}=await supabase.auth.updateUser({password:data.get('password')})
    if(error) throw new Error('Link inválido ou senha recusada. Solicite uma nova recuperação.')
    await supabase.auth.signOut();location.assign('/login')

   }
  } catch(error) {setMessage(error.message)} finally {setBusy(false)}
 }
 return <main className="login-page"><a href="/">PARADISE</a><section className="login-card">
  <h1>{mode==='signup'?'Crie sua conta':mode==='reset'?'Nova senha':mode==='account'?'Minha conta':'Checkout'}</h1>
  {mode==='account' ? <>
   {!loaded ? <p>Carregando…</p> : !user ? <a href="/login">Entre para acessar seus pedidos</a> : <><p>{user.email}</p><Sales userId={user.id}/><button onClick={async()=>{await supabase.auth.signOut();location.assign('/login')}}>Sair</button></>}
  </> : <form onSubmit={submit}>
   {mode==='signup' && <label>E-mail<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>}
   <><label>Senha (mínimo 12 caracteres)<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required/></label><label>Confirme a senha<input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" required/></label></>
   <button disabled={busy}>{busy?'Aguarde…':mode==='signup'?'Criar conta':mode==='reset'?'Salvar senha':'Continuar para pagamento'}</button>
  </form>}
  <p role="status">{message}</p>{!user && <><a href="/login">Entrar</a> · <a href="/criar-conta">Criar conta</a> · </>}<a href="/sites-premium">Vitrine</a>
 </section></main>
}
