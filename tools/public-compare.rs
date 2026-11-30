// Read-only worker. stdin contains NUL-terminated UTF-8 source/destination pairs.
use std::fs::File;
use std::io::{self, Read};
use std::process::ExitCode;

fn compare() -> io::Result<bool> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let mut paths = input.split_terminator('\0');
    // Reuse allocation across our small browser assets and the larger videos.
    let (mut left, mut right) = (Vec::new(), Vec::new());
    while let Some(source) = paths.next() {
        let output = paths.next().ok_or(io::ErrorKind::InvalidInput)?;
        left.clear();
        right.clear();
        File::open(source)?.read_to_end(&mut left)?;
        File::open(output)?.read_to_end(&mut right)?;
        if left != right {
            return Ok(false);
        }
    }
    Ok(true)
}

fn main() -> ExitCode {
    match compare() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(3),
        Err(error) => {
            eprintln!("Asset comparison failed: {error}");
            ExitCode::FAILURE
        }
    }
}
