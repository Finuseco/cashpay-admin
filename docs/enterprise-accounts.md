# Comptes entreprise

Sur la fiche d’un client actif, un Admin peut ouvrir « Compte entreprise et salaires ». Cette opération conserve le rôle, l’ID Wallet, le PIN et les coordonnées d’identité ; elle attribue le type existant `business` et remplace `full_name` par la raison sociale. Elle ne crée ni rôle PartnerB2B ni clés API. Un gérant peut être désigné par son Wallet ID existant.

Créer d’abord le tarif `ENTERPRISE_MONTHLY` dans la gestion des frais : pays ou GBL, devise, montant fixe positif, un seul palier minimum 0 / maximum 0. Le formulaire affiche le montant, demande son acceptation et le PIN Admin. Un tarif modifié entre consultation et confirmation provoque un refus sans activation.

Le contrat JSON du journal `ENTERPRISE_CONFIG` est commun avec CashPay Web, dans `super_agent_interventions` : `key`, `active`, `managerId`, `monthlyCurrency`, `billingFrom`, `companyName`, `activationMonthlyAmount`. Aucun ajout de table, colonne ou ENUM n’est requis. Les événements d’équipe, salariés, retenues, paies et factures restent également dans ce journal existant ; seul l’Admin les voit dans l’historique général du back-office, pas l’AccountManager.

L’espace de paie est sur CashPay Web, `/enterprise`, réservé au titulaire/gérant et aux collaborateurs habilités. Le gérant valide les retenues ; le gérant ou le trésorier confirme un lot avec son PIN. Solde insuffisant, devis périmé ou litige non résolu : aucun paiement partiel. Les commandes de cartes assistées utilisent aussi l’exonération entreprise effective, sans supprimer le principal acheté ou les taxes.

Le forfait mensuel est prélevé par le worker Web `cashpay-enterprise-billing`, à activer après mise à jour/compilation/redémarrage Web avec `npm run enterprise:enable`. Aucun nouveau secret n’est nécessaire. Un forfait échu impayé bloque les nouvelles opérations exonérées ; un compte simplement de type `business`, sans activation administrative, conserve ses frais habituels. Les montants du forfait sont comptabilisés dans les revenus par devise.

L’activation conserve une alerte en base et utilise la file de communication existante lorsqu’elle est disponible ; sinon elle utilise la notification et le SMTP existants. Les traitements financiers et la paie complète sont documentés dans CashPay Web, `docs/20261114-enterprise-payroll.md`.

Validation : contrôle JavaScript et pages actives ; activation Admin relue par le moteur Web sur base PostgreSQL isolée ; tarif changé refusé, rôle inchangé et notification sans table de messagerie additionnelle ; formulaire réel vérifié en navigateur avec API interceptée (forfait, CSRF, PIN, rafraîchissement). Aucun paiement ni envoi de production exécuté pendant ces vérifications.
