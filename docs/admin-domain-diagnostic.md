# Sous-domaine admin : page de connexion absente

Symptôme : `admin.cashpay-all.com` affiche une autre application (page candidats du site principal) ou des erreurs au lieu de `/login`.

Le code de connexion du dépôt est correct ; la confusion vient de la publication : un autre bloc Nginx (joker `*.cashpay-all.com`, `default_server`) ou un autre processus sur le port 8010 répond à la place de Cashpay Admin.

## Détecter (lecture seule, sur le VPS)

```bash
node deploy/diagnose-admin-domain.js
```

Le script interroge `/healthz` en local et via le domaine. Cashpay Admin répond `{"status":"ok","service":"cashpay-admin"}` avec l'en-tête `X-Cashpay-Service: admin`. Il liste aussi le processus qui écoute sur 8010 et les blocs Nginx pouvant répondre pour le domaine.

## Garde-fous ajoutés

- Si le port est déjà pris, le service s'arrête avec un message explicite (plus de redémarrages silencieux pendant qu'une autre application répond sur 8010).
- En production, un hôte différent de `ADMIN_PUBLIC_ORIGIN` est redirigé vers l'origine admin (GET) ou refusé (421). Les hôtes loopback restent acceptés.
- Une page inconnue ouverte dans un navigateur renvoie vers `/login` ; les appels `/api` gardent leurs réponses JSON.
- Le modèle Nginx redirige `/` vers `/login`.

## À vérifier côté VPS

1. `server_name admin.cashpay-all.com;` n'apparaît que dans le bloc admin, avec `proxy_pass http://127.0.0.1:8010;`.
2. Aucun autre bloc n'utilise `*.cashpay-all.com`, `server_name _` ou `default_server` pour le port 443 avec ce certificat.
3. Le port 8010 appartient à `cashpay-admin` (`pm2 list`, `ss -ltnp 'sport = :8010'`).
4. `nginx -t` avant `systemctl reload nginx`, puis `curl -I https://admin.cashpay-all.com/healthz`.

## Cause constatée le 8 décembre 2026

Le port 8010 était occupé par l'application des candidatures (réponse `410 endpoint_moved` sur `/healthz`). L'admin ne pouvait pas démarrer et Nginx envoyait `admin.cashpay-all.com` vers cette autre application. L'admin est donc déplacé sur le port **8011** (`deploy/ecosystem.config.cjs`, `deploy/nginx.conf.example`, `.env.example`). Sur un serveur existant : `PORT=8011 pm2 restart cashpay-admin --update-env && pm2 save`, puis remplacer `proxy_pass http://127.0.0.1:8010` par `8011` dans le seul bloc admin de Nginx.
