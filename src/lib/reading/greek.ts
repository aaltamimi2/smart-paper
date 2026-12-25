/** The names of the Greek letters, also of the signs that look like them */
export const GREEK_NAMES: Record<string, string> = Object.fromEntries(
  'α alpha,β beta,γ gamma,δ delta,ε epsilon,ϵ epsilon,ζ zeta,η eta,θ theta,ϑ theta,ι iota,κ kappa,λ lambda,μ mu,µ mu,ν nu,ξ xi,π pi,ϖ varpi,ρ rho,ϱ rho,σ sigma,ς sigma,τ tau,υ upsilon,φ phi,ϕ phi,χ chi,ψ psi,ω omega,Γ gamma,Δ delta,∆ delta,Θ theta,Λ lambda,Ξ xi,Π pi,Σ sigma,Υ upsilon,Φ phi,Ψ psi,Ω omega'
    .split(',').map((s) => s.split(' ')),
);
