output "app_url" {
  description = "Where the app will be served once DNS for app_domain points at Vercel."
  value       = local.app_url
}

output "google_redirect_uri" {
  description = "Register this exact redirect URI on the Google OAuth client."
  value       = "${local.app_url}/api/auth/callback"
}

output "app_dns" {
  description = "DNS record to create for app_domain (DNS-only, not proxied). When app_domain is under publish_domain, this record is more specific than the Worker wildcard and must stay unproxied so the editor never hits the sites Worker."
  value       = "CNAME ${var.app_domain} -> cname.vercel-dns.com"
}

output "marketing_url" {
  description = "Public marketing origin. Empty when marketing_domain is not set (marketing and the editor share app_domain)."
  value       = var.marketing_domain == "" ? "" : "https://${var.marketing_domain}"
}

output "marketing_dns" {
  description = "DNS for marketing_domain, DNS-only. An apex often needs ALIAS, ANAME, or CNAME flattening instead of a plain CNAME. Empty when marketing_domain is not set."
  value       = var.marketing_domain == "" ? "" : "Point ${var.marketing_domain} at Vercel (CNAME cname.vercel-dns.com, DNS-only; apex may need ALIAS/ANAME). The *. wildcard does not include the apex."
}

output "wrangler_config" {
  description = "Deploy the site-serving Worker with: npx wrangler deploy -c <this path>."
  value       = local_file.wrangler.filename
}

output "pagefirst_version" {
  value = var.pagefirst_version
}
