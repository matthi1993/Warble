use std::net::IpAddr;

pub const SYNC_PORT: u16 = 49152;

/// Every private LAN address of this computer, freshest first. Read at
/// pairing time so DHCP changes, VPNs and multiple adapters are handled.
pub fn lan_endpoints() -> Vec<String> {
    let mut addresses: Vec<IpAddr> = Vec::new();
    if let Ok(ip) = local_ip_address::local_ip() {
        if is_private(&ip) && !ip.is_loopback() {
            addresses.push(ip);
        }
    }
    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (_, ip) in interfaces {
            if ip.is_ipv4() && is_private(&ip) && !ip.is_loopback() && !addresses.contains(&ip) {
                addresses.push(ip);
            }
        }
    }
    if addresses.is_empty() {
        addresses.push(IpAddr::from([127, 0, 0, 1]));
    }
    addresses.into_iter().map(|ip| format!("http://{ip}:{SYNC_PORT}")).collect()
}

pub fn is_private(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_private() || ip.is_loopback() || ip.is_link_local(),
        IpAddr::V6(ip) => {
            if let Some(mapped) = ip.to_ipv4_mapped() {
                return is_private(&IpAddr::V4(mapped));
            }
            ip.is_unique_local() || ip.is_loopback() || ip.is_unicast_link_local()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_lan_addresses() {
        assert!(is_private(&"192.168.1.4".parse().unwrap()));
        assert!(is_private(&"10.2.3.4".parse().unwrap()));
        assert!(is_private(&"::ffff:192.168.1.4".parse().unwrap()));
        assert!(!is_private(&"8.8.8.8".parse().unwrap()));
        assert!(lan_endpoints().iter().all(|endpoint| endpoint.ends_with(":49152")));
    }
}
