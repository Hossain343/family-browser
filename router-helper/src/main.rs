//! Minimal loopback SOCKS5 bridge, adapted from the router path in vpnshare-rs.
#![allow(dead_code, unused_macros, unused_variables, unused_assignments)]
macro_rules! log_info { ($($arg:tt)*) => { eprintln!($($arg)*) }; }
macro_rules! log_warn { ($($arg:tt)*) => { eprintln!($($arg)*) }; }
macro_rules! log_trace { ($($arg:tt)*) => { () }; }
mod net;
mod dns;
mod util {
    pub fn random_u16() -> u16 {
        use std::hash::{BuildHasher, Hasher};
        let s = std::collections::hash_map::RandomState::new();
        let mut h = s.build_hasher();
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos());
        h.finish() as u16
    }
}
use std::{io, net::{IpAddr, Ipv4Addr}, sync::Arc};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}};

async fn handle(mut client: TcpStream, nic: Arc<net::NicInfo>, dns: Arc<dns::ModemDns>) -> io::Result<()> {
    let mut head = [0u8; 2]; client.read_exact(&mut head).await?;
    if head[0] != 5 || head[1] == 0 { return Err(io::ErrorKind::InvalidData.into()); }
    let mut methods = vec![0; head[1] as usize]; client.read_exact(&mut methods).await?;
    if !methods.contains(&0) { client.write_all(&[5, 255]).await?; return Ok(()); }
    client.write_all(&[5,0]).await?;
    let mut req=[0u8;4]; client.read_exact(&mut req).await?;
    if req[0]!=5 || req[1]!=1 || req[2]!=0 { let _=client.write_all(&[5,7,0,1,0,0,0,0,0,0]).await; return Ok(()); }
    let ips: Vec<IpAddr> = match req[3] {
        1 => {let mut ip=[0;4]; client.read_exact(&mut ip).await?; vec![IpAddr::V4(Ipv4Addr::from(ip))]},
        3 => {let len=client.read_u8().await? as usize; let mut host=vec![0;len];client.read_exact(&mut host).await?;let host=std::str::from_utf8(&host).map_err(|_|io::Error::new(io::ErrorKind::InvalidData,"bad hostname"))?; let gw=nic.gateway.ok_or_else(||io::Error::new(io::ErrorKind::NotConnected,"router DNS unavailable"))?; dns.resolve(&nic,gw,host).await.map_err(|e|io::Error::new(io::ErrorKind::NotFound,e))?},
        _ => {let _=client.write_all(&[5,8,0,1,0,0,0,0,0,0]).await;return Ok(())}
    };
    let port=client.read_u16().await?; if port==0 { return Err(io::ErrorKind::InvalidInput.into()); }
    let mut remote=None;
    for ip in ips.into_iter().filter(|x| x.is_ipv4()).take(4) {
        match net::connect_tcp_on_nic(&nic,ip,port).await { Ok(s)=> {remote=Some(s);break;}, Err(e)=>eprintln!("router TCP connection failed: {}",e) }
    }
    match remote {
        Some(mut remote) => { client.write_all(&[5,0,0,1,0,0,0,0,0,0]).await?; let _=tokio::io::copy_bidirectional(&mut client,&mut remote).await; },
        None => { let _=client.write_all(&[5,4,0,1,0,0,0,0,0,0]).await; }
    }
    Ok(())
}
#[tokio::main]
async fn main() -> io::Result<()> {
    if !cfg!(windows) { return Err(io::Error::new(io::ErrorKind::Unsupported,"router helper requires Windows")); }
    let journal=std::env::var_os("FAMILY_ROUTER_JOURNAL").ok_or_else(||io::Error::new(io::ErrorKind::InvalidInput,"route journal path missing"))?;
    let journal=std::path::PathBuf::from(journal);
    net::cleanup_stale_routes(&journal).map_err(|e|io::Error::new(io::ErrorKind::Other,e))?;
    net::init_route_log(journal);
    let nic=Arc::new(net::detect_nic("auto","auto").await.map_err(|e|io::Error::new(io::ErrorKind::NotFound,e))?);
    if nic.gateway.is_none() { return Err(io::Error::new(io::ErrorKind::NotFound,"physical adapter has no router")); }
    let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await?;
    println!("{}", serde_json::json!({"port":listener.local_addr()?.port(),"adapter":nic.name,"ip":nic.ip.to_string(),"gateway":nic.gateway.unwrap().to_string()}));
    let dns=Arc::new(dns::ModemDns::new());
    let mut tasks=tokio::task::JoinSet::new();
    let mut input=tokio::io::stdin();
    loop {
        tokio::select! {
            _ = input.read_u8() => break,
            incoming = listener.accept() => {
                let (stream,peer)=incoming?;
                if !peer.ip().is_loopback() {continue;}
                let n=nic.clone(); let d=dns.clone();
                tasks.spawn(async move {
                    match tokio::time::timeout(std::time::Duration::from_secs(3600),handle(stream,n,d)).await {
                        Ok(Err(e)) => eprintln!("router connection failed: {}",e),
                        Err(_) => eprintln!("router connection timed out"),
                        _ => {},
                    }
                });
            }
            Some(_) = tasks.join_next(), if !tasks.is_empty() => {},
        }
    }
    tasks.abort_all(); while tasks.join_next().await.is_some() {}
    net::cleanup_host_routes().map_err(|e|io::Error::new(io::ErrorKind::Other,e))?;
    Ok(())
}
