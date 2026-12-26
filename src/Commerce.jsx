import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import './Login.css'
import './sales.css'
import { Checkout, Sales } from './Sales'
import { AiProjectsList } from './AiProjects'

export default function Commerce({ mode }) {
  return mode === 'checkout' ? <Checkout /> : <AccountCommerce mode={mode} />
}

function AccountCommerce({ mode }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [user, setUser] = useState(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let alive = true
    supabase.auth.getUser().then(auth => {
      if (!alive) return
      setUser(auth.data.user)
      setLoaded(true)
      if (auth.error && auth.error.name !== 'AuthSessionMissingError') {
        setMessage('Não foi possível verificar sua sessão. Tente novamente.')
      }
    }).catch(() => {
      if (alive) {
        setLoaded(true)
        setMessage('Não foi possível conectar. Atualize a página para tentar novamente.')
      }
    })
    return () => { alive = false }
  }, [mode])

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMessage('')
    const data = new FormData(e.currentTarget)
    try {
      if (mode === 'signup') {
        const password = data.get('password')
        if (password !== data.get('confirm')) throw new Error('As senhas não coincidem.')
        const { error } = await supabase.auth.signUp({
          email: data.get('email'),
          password,
          options: { emailRedirectTo: `${location.origin}/login` }
        })
        if (error) throw new Error('Não foi possível cadastrar. Verifique os dados ou tente recuperar sua conta.')
        setMessage('Se o cadastro puder ser concluído, você receberá um e-mail de confirmação.')
      } else if (mode === 'reset') {
        if (data.get('password') !== data.get('confirm')) throw new Error('As senhas não coincidem.')
        const { error } = await supabase.auth.updateUser({ password: data.get('password') })
        if (error) throw new Error('Link inválido ou senha recusada. Solicite uma nova recuperação.')
        await supabase.auth.signOut()
        location.assign('/login')
      }
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'account') {
    return (
      <main className="ck-shell">
        <header className="ck-topbar">
          <a href="/" className="ck-brand">
            <span>PARA<b>DISE</b></span>
            <small>DIGITAL EXPERIENCE</small>
          </a>
          <nav className="ck-nav" aria-label="Navegação da conta">
            <a href="/sites-premium">Vitrine</a>
            <a href="/checkout">Checkout</a>
            <a href="/ondemand">On-Demand</a>
            {user && (
              <button
                type="button"
                className="ck-signout"
                onClick={async () => { await supabase.auth.signOut(); location.assign('/login') }}
              >
                Sair
              </button>
            )}
          </nav>
        </header>

        <div className="ck-container ck-account-container">
          <div className="ck-intro">
            <span className="ck-eyebrow">PARADISE · ÁREA DO CLIENTE</span>
            <h1>Minha conta</h1>
            {user && <p className="ck-user-email">{user.email}</p>}
          </div>

          {message && <p className="ck-status" role="status">{message}</p>}

          {!loaded ? (
            <div className="ck-panel">
              <p className="ck-muted">Carregando sua conta…</p>
            </div>
          ) : !user ? (
            <section className="ck-panel ck-guest-card">
              <h2>Acesse seus pedidos</h2>
              <p className="ck-muted">Entre na sua conta para acompanhar compras, aprovar propostas On-Demand e finalizar pagamentos pendentes.</p>
              <div className="ck-guest-actions">
                <a href="/login" className="sales-btn-primary">Entrar ↗</a>
                <a href="/criar-conta" className="sales-btn-ghost">Criar conta</a>
              </div>
            </section>
          ) : (
            <>
              <Sales userId={user.id} />
              <AiProjectsList userId={user.id} />
            </>
          )}
        </div>
      </main>
    )
  }

  return (
    <main className="login-page">
      <a href="/" className="login-brand">
        PARA<span>DISE</span>
        <small>DIGITAL EXPERIENCE</small>
      </a>

      <section className="login-card">
        <span className="login-eyebrow">
          {mode === 'signup' ? 'NEW ACCOUNT' : 'PASSWORD RESET'}
        </span>
        <h1>
          {mode === 'signup' ? <>Crie sua <span>conta.</span></> : <>Nova <span>senha.</span></>}
        </h1>
        <p className="login-subtitle">
          {mode === 'signup'
            ? 'Cadastre seu e-mail para acompanhar pedidos, propostas e pagamentos.'
            : 'Defina uma nova senha forte com pelo menos 12 caracteres.'}
        </p>

        <form onSubmit={submit}>
          {mode === 'signup' && (
            <label>
              E-mail
              <input name="email" type="email" autoComplete="email" placeholder="voce@exemplo.com" required maxLength={254} />
            </label>
          )}
          <label>
            Senha (mínimo 12 caracteres)
            <input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" placeholder="••••••••••••" required />
          </label>
          <label>
            Confirme a senha
            <input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" placeholder="••••••••••••" required />
          </label>
          <button disabled={busy}>
            {busy ? 'AGUARDE…' : mode === 'signup' ? 'CRIAR CONTA ↗' : 'SALVAR SENHA ↗'}
          </button>
        </form>

        {message && <p className="login-message" role="status">{message}</p>}

        <div className="login-register">
          <a href="/login" className="login-text-button">Entrar</a>
          {' · '}
          <a href="/sites-premium" className="login-text-button">Voltar à vitrine</a>
        </div>
      </section>

      <footer className="login-footer">
        <span>SECURE ACCESS</span>
        <span>PARADISE DIGITAL EXPERIENCE</span>
      </footer>
    </main>
  )
}
