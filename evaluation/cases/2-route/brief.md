Ajouter l’annulation d’une commande
Ajouter la route POST /orders/:id/cancel. Elle passe une commande payée au statut « canceled », remet ses articles en stock et renvoie la commande. Une commande expédiée (statut « shipped ») ne peut pas être annulée. Respecter les conventions des autres routes.
