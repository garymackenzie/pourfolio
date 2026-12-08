# Pourfolio on a Synology

These are the [README](../README.md) steps translated into DSM's screens. Nothing in Pourfolio is
specific to Synology.

## Run it in Container Manager

1. Create a folder for the data in File Station, for example `docker/pourfolio`.
2. In Container Manager, open **Registry**, choose **Settings**, **Add**, and add a registry
   named `ghcr` with the URL `https://ghcr.io`, then select it and choose **Use**.
3. Search for `garymackenzie/pourfolio`, download it and pick the `latest` tag.
4. In **Image**, select it and choose **Run**. Turn on auto-restart, then on the next page:
   - Port: a local port of your choice (say `8080`) to container port `8080`.
   - Volume: your `docker/pourfolio` folder mounted at `/data`, read/write.
   - Environment: add `ANTHROPIC_API_KEY` with your key.
5. Open `http://<your-nas>:8080`.

To update by hand: download the `latest` tag again in **Registry**, then in **Container** choose
**Action**, **Reset**.

## Automatic updates

1. In **Registry**, switch back to Docker Hub, search for `nickfedor/watchtower`, and download
   the `latest` tag.
2. In **Image**, select it and choose **Run**. Name it `watchtower` and turn on auto-restart.
3. Volume: choose **Add File** and map `/var/run/docker.sock` to `/var/run/docker.sock`. If the
   file picker will not offer it, run the README's `docker run` command over SSH with `sudo`.
4. Environment: `WATCHTOWER_LABEL_ENABLE` = `true`, `WATCHTOWER_POLL_INTERVAL` = `300`,
   `WATCHTOWER_CLEANUP` = `true`.

Watchtower's log is in Container Manager under **Container**, `watchtower`, **Log**.

## HTTPS and remote access

Set `POURFOLIO_PASSWORD` and `POURFOLIO_TRUST_PROXY=true` on the Pourfolio container first.

1. **A name.** Control Panel, **External Access**, **DDNS**, **Add**. Choose Synology as the
   provider and pick a hostname, for example `yourname.synology.me`. Leave "Get a certificate
   from Let's Encrypt" ticked, which also creates the certificate.
2. **The reverse proxy.** Control Panel, **Login Portal**, **Advanced**, **Reverse Proxy**,
   **Create**. Source: protocol HTTPS, your hostname, port `443`, and tick **Enable HSTS**.
   Destination: protocol HTTP, hostname `localhost`, the local port you gave the container.
3. **The certificate.** Control Panel, **Security**, **Certificate**, **Settings**, and choose the
   Let's Encrypt certificate for the reverse proxy entry you just made.
4. **The router.** Forward port `443` to the NAS, and port `80` so DSM can renew the certificate.
   Forward nothing else: not the container's own port and not DSM's.

## Backups off the NAS

Include the `docker/pourfolio` folder in a Hyper Backup task, or point `POURFOLIO_BACKUP_DIR` at
a folder on another volume.
